'use strict';
// The ClickHouse servers of the road rig (`dbRoadServers.cjs`, the group `clickhouse`).
//
//   ch         ClickHouse 26.12 that takes TLS only, with a self-signed certificate; its second start has another one.
//   ch-plain   ClickHouse 24.8 with no TLS. This version gives a password sent as HTTP Basic back to a query.
//
// `road` has the rig's password. `default` has none and signs in from inside the container only: the rig reads the system tables as it.

/** The tag `26.12.14.7` alone has no shell, and the start below needs one. */
const CLICKHOUSE_IMAGES = {
  clickhouse26: 'clickhouse/clickhouse-server:26.12.14.7-ubuntu@sha256:10abd2eeaaa2e91ccddc1bfbab8c719f716985f67adb706c04558b67a48dabd3',
  clickhouse24: 'clickhouse/clickhouse-server:24.8.14.39@sha256:1ffa82edee000a42c09313bd9f1293d94c570aee74babc1b3ca9983a35fa597b',
};

const TLS = [
  '<http_port remove="remove"/>', '<https_port>8443</https_port>',
  '<openSSL><server><certificateFile>/rig/server.pem</certificateFile><privateKeyFile>/rig/server.pem</privateKeyFile><verificationMode>none</verificationMode></server></openSSL>',
].join('');
/** Everything it does is logged, so that a password in a log would be seen. */
const config = (options) => [
  '<clickhouse>', '<logger><level>trace</level><console>1</console></logger>',
  '<text_log replace="replace"><database>system</database><table>text_log</table><level>trace</level><flush_interval_milliseconds>1000</flush_interval_milliseconds></text_log>', options, '</clickhouse>',
].join('');
const USERS = [
  '<clickhouse><users>', '<default><networks replace="replace"><ip>127.0.0.1</ip><ip>::1</ip></networks></default>',
  '<road><password_sha256_hex>@HASH@</password_sha256_hex><networks><ip>::/0</ip></networks><profile>default</profile><quota>default</quota></road>', '</users></clickhouse>',
].join('');
const SETUP = [
  'create database rig', 'create table rig.c (id UInt8, big UInt64) engine = MergeTree order by id', 'create table rig.written (word String) engine = MergeTree order by word',
  'insert into rig.c values (1, 9007199254740993)',
].join('; ');

/** The images have no `openssl`, so both certificates come in the environment. The server itself starts without the password in its environment. */
const START = [
  'set -e', 'mkdir -p /rig && cd /rig', 'pair=$RIG_SECOND; [ -e started ] || pair=$RIG_FIRST', 'printf "%s\\n" "$pair" > server.pem', 'chown -R clickhouse /rig',
  'printf "%s" "$RIG_CONFIG" > /etc/clickhouse-server/config.d/rig.xml',
  'printf "%s" "$RIG_USERS" | sed "s/@HASH@/$(printf "%s" "$RIG_WORD" | sha256sum | cut -d" " -f1)/" > /etc/clickhouse-server/users.d/rig.xml',
  'if [ ! -e started ]; then (until clickhouse-client -q "select 1" > /dev/null 2>&1; do sleep 0.2; done; clickhouse-client --multiquery -q "$RIG_SETUP") & fi', 'touch started',
  'unset RIG_WORD RIG_FIRST RIG_SECOND pair', 'exec /entrypoint.sh',
].join('\n');

/** Every log that ClickHouse keeps in its tables, but for those of numbers only, each under its name. */
const CLICKHOUSE_TABLES = ['bash', '-c', [
  'clickhouse-client -q "system flush logs"',
  `for table in $(clickhouse-client -q "select name from system.tables where database = 'system' and name like '%\\_log' and not match(name, 'metric|trace_log|part_log|processors')"); do`,
  '  echo "TABLE $table"; clickhouse-client -q "select * from system.$table format TSV"', 'done',
].join('\n')];

/** What each server is, as `dbRoadServers.cjs` starts it. */
function clickhouseServers(word) {
  const one = (image, options) => ({
    image, entry: 'bash', certified: true, env: { RIG_WORD: word, RIG_CONFIG: config(options), RIG_USERS: USERS, RIG_SETUP: SETUP, CLICKHOUSE_SKIP_USER_SETUP: '1' }, command: ['-c', START],
    up: ['bash', '-c', 'clickhouse-client -q "select big from rig.c" | grep -q 9007199254740993'],
  });
  return { ch: one('clickhouse26', TLS), 'ch-plain': one('clickhouse24', '') };
}

module.exports = { CLICKHOUSE_IMAGES, CLICKHOUSE_TABLES, clickhouseServers };
