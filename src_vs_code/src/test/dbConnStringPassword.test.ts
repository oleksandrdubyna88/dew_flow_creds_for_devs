import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { withNewPassword } from '../dbConnStringPassword';

/** A rotation writes the new password into a string that somebody typed. What else the string says, a demand for TLS above all, is theirs (#622). */

const NEW = 'n@w/p:?&=';
const IN_URL = encodeURIComponent(NEW);

test('a rotation changes the password and no other character', () => {
  const CHANGED: ReadonlyArray<readonly [string, string]> = [
    ['postgresql://u:old@h:5432/d?sslmode=require&options=-c%20a%3Db', `postgresql://u:${IN_URL}@h:5432/d?sslmode=require&options=-c%20a%3Db`],
    ['mysql://u%40x:old@h/d?ssl-mode=REQUIRED', `mysql://u%40x:${IN_URL}@h/d?ssl-mode=REQUIRED`],
    ['mongodb+srv://u:old@h/?authSource=admin', `mongodb+srv://u:${IN_URL}@h/?authSource=admin`],
    ['mysql://http://u:old@h/d', `mysql://http://u:${IN_URL}@h/d`],
    ['postgres://u:o@ld@h/d', `postgres://u:${IN_URL}@h/d`],
    ['postgres://u@h:5432/d', `postgres://u:${IN_URL}@h:5432/d`],
    ['Server=h,1433;Database=d;User Id=u;Password=old;Encrypt=True;', `Server=h,1433;Database=d;User Id=u;Password=${NEW};Encrypt=True;`],
    ['Driver={ODBC Driver 18};Server=h;Uid=u; PWD = {old} ;Encrypt=yes', `Driver={ODBC Driver 18};Server=h;Uid=u; PWD =${NEW};Encrypt=yes`],
    ['jdbc:sqlserver://h:1433;user=u;password=old;encrypt=true', `jdbc:sqlserver://h:1433;user=u;password=${NEW};encrypt=true`],
    ['Server=h;User Id=u;; ', `Server=h;User Id=u;; Password=${NEW}`],
    ['Server=h;User Id=u', `Server=h;User Id=u;Password=${NEW}`],
    ['Server=h;User Id=u;Application Name="a""b";Password="o""ld"', `Server=h;User Id=u;Application Name="a""b";Password=${NEW}`],
  ];
  for (const [stored, expected] of CHANGED) {
    assert.equal(withNewPassword(stored, NEW), expected, stored);
  }
});

test('a string in which the password cannot be told for certain is not touched', () => {
  const REFUSED: ReadonlyArray<readonly [string, string?]> = [
    ['mongodb://u:old@a:27017,b:27017/d?replicaSet=x'],
    ['postgres://h/d'],
    ['postgres://u:old@h/d?pass%77ord=other'],
    ['mongodb://u:old@h/d?retryWrites=true&PassWord=other'],
    ['postgres://u:o/ld@h/d'],
    ['Server=h;Integrated Security=true'],
    ['Server=h;Integrated Security=true;Password=old'],
    ['Server=h;User Id=u;Password==Hint=keep'],
    ['Server=h;User Id=u;Application Name="a""b;Password=old;c"'],
    ['Server=h;User Id=u;Password=a;Pwd=b'],
    ['Server=h;User Id=u;Password="a;b"'],
    ['Server=h;User Id=u;Application Name="x;Password=y"'],
    ['Server=h;User Id=u;Password=old', 'a;b'],
    ['Server=h;User Id=u;Password={old;x};Encrypt=True'],
    ['Server=h;User Id=u;Password=old', ' a'],
    ['Server=h;User Id=u;Password={old}', '{a}b'],
    ['Server=h;User Id=u;Password=old', '=a'],
    ['hello'],
  ];
  for (const [stored, password = NEW] of REFUSED) {
    assert.equal(withNewPassword(stored, password), undefined, stored);
  }
});
