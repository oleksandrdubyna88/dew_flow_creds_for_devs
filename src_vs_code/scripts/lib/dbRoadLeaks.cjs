'use strict';
// What a stranger's server may hold after a call, and what it may not. `formsOf` lists every form in which the three clients can give a password away: the word itself (clear, UTF-16 as SQL
// Server's login has it, base64, and with SQL Server's fixed scramble, which anyone undoes), and the two answers that stand for it (PostgreSQL's md5, MySQL's SHA-1 and SHA-256 answers to a
// greeting's numbers, and what comes out of the server's own RSA key). Not in the list, and said apart by the leg that sees it: a SCRAM client-first message (the user's name and a random word) and a SCRAM proof.
const crypto = require('node:crypto');

const hash = (name, ...parts) => parts.reduce((sum, part) => sum.update(part), crypto.createHash(name)).digest();
const xor = (one, two) => Buffer.from(one.map((byte, at) => byte ^ two[at % two.length]));
/** SQL Server's login message: each byte's halves swapped, then one fixed number. */
const loginScramble = (bytes) => Buffer.from(bytes.map((byte) => (((byte << 4) & 0xf0) | (byte >> 4)) ^ 0xa5));

const nativeAnswer = (word, nonce) => xor(hash('sha1', word), hash('sha1', nonce, hash('sha1', hash('sha1', word))));
const sha2Answer = (word, nonce) => xor(hash('sha256', word), hash('sha256', hash('sha256', hash('sha256', word)), nonce));

/**
 * The word as any base64 text has it, also one with a user before it (HTTP Basic): what stands before it moves it by no byte, one or two. Its first and last letters can hold bits of a
 * neighbour, so they are left out.
 */
const inBase64 = (clear) => [0, 1, 2].map((before) =>
  Buffer.from(Buffer.concat([Buffer.alloc(before), clear]).toString('base64').slice(Math.ceil((before * 8) / 6), Math.floor(((before + clear.length) * 8) / 6))));

/** Every giveaway form as `[name, bytes]`. `nonces` are the numbers the servers of the leg sent. */
function formsOf({ user, word, nonces = [] }) {
  const clear = Buffer.from(word, 'utf8');
  const wide = Buffer.from(word, 'utf16le');
  const md5 = hash('md5', clear, Buffer.from(user)).toString('hex');
  const fixed = [
    ['the clear word', clear], ['the word in UTF-16', wide], ...inBase64(clear).map((form) => ['the word in base64', form]),
    ['the word in SQL Server\'s login scramble', loginScramble(wide)], ['PostgreSQL\'s stored md5', Buffer.from(md5)],
    ['the word\'s SHA-1', hash('sha1', clear)], ['the word\'s SHA-256', hash('sha256', clear)],
  ];
  const answers = nonces.flatMap((nonce) => [
    ['PostgreSQL\'s md5 answer', Buffer.from(hash('md5', md5, nonce).toString('hex'))],
    ['MySQL\'s SHA-1 answer', nativeAnswer(clear, nonce)], ['MySQL\'s SHA-256 answer', sha2Answer(clear, nonce)],
  ]);
  return [...fixed, ...answers];
}

/** The names of the forms that `bytes` holds. */
const leaksIn = (bytes, secret) => formsOf(secret).filter(([, form]) => bytes.includes(form)).map(([name]) => name);

/** What a message encrypted for a server's RSA key says to that server: the bytes with the greeting's numbers taken off again, or nothing when it is no such message. */
function openedByKey(message, privateKey, nonce) {
  try {
    const padded = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, message);
    return xor(padded, nonce);
  } catch {
    return Buffer.alloc(0);
  }
}

/** What MySQL's client says to any greeting without TLS, before the server names a way to sign in: an answer to the greeting's numbers. Not the password, but words can be tried against it. */
const MYSQL_FIRST_ANSWER = 'MySQL\'s SHA-256 answer';

/** The random letters at the end of a password (`newWord`): the same in every quoting. */
const tailOf = (word) => word.slice(-18);
const masked = (word, text) => text.replaceAll(tailOf(word), '***');

/** Whether a text holds the password in any form, or in any quoting. */
const holdsWord = (text, secret) => text.includes(tailOf(secret.word)) || leaksIn(Buffer.from(text), secret).length > 0;

module.exports = { leaksIn, masked, holdsWord, openedByKey, MYSQL_FIRST_ANSWER };
