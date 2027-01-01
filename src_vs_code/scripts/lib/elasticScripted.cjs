'use strict';
// What Elasticsearch 6.8 says to three requests, for the Windows harness (`mongoInWsl.sh`), where the real one would cost a gigabyte: `GET /` without a login is asked for one, a wrong login is refused, and
// the search of `dbRoadElastic.cjs` is answered. Its output is its log: every request, and every login with its user.
//
//   node elasticScripted.cjs <port>        standard input: the password of `road`
const http = require('node:http');
const { readFileSync } = require('node:fs');

const word = readFileSync(0, 'utf8').replace(/\n$/, '');
const FOUND = '{"took":1,"timed_out":false,"hits":{"total":1,"max_score":1.0,"hits":[{"_index":"orders","_type":"_doc","_id":"1","_score":1.0,"fields":{"big":[9007199254740993]}}]}}';
const ASKS = { 'WWW-Authenticate': 'Basic realm="security" charset="UTF-8"' };

/** The user and the password of HTTP Basic, or nothing. */
function loginOf({ authorization = '' }) {
  const [, user, password] = /^([^:]*):(.*)$/s.exec(Buffer.from(authorization.replace(/^Basic /, ''), 'base64').toString('utf8')) ?? [];
  return user === undefined ? undefined : { user, password };
}

function answerTo(request) {
  const login = loginOf(request.headers);
  console.log(`${request.method} ${request.url}${login === undefined ? '' : `, a login of ${login.user}`}`);
  if (login?.user !== 'road' || login.password !== word) {
    return [401, '{"error":{"type":"security_exception"},"status":401}', ASKS];
  }
  return `${request.method} ${request.url}` === 'POST /orders/_search' ? [200, FOUND, {}] : [404, '{"status":404}', {}];
}

http.createServer((request, response) => {
  request.resume().on('end', () => {
    const [status, body, headers] = answerTo(request);
    response.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=UTF-8', 'Content-Length': Buffer.byteLength(body) }).end(body);
  });
}).listen(Number(process.argv[2]), '127.0.0.1');
