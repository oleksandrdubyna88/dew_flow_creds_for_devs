'use strict';
// The Elasticsearch servers of the road rig (`dbRoadServers.cjs`, the group `elasticsearch`).
//
//   es         Elasticsearch 9.6 that takes TLS only, with a self-signed certificate; its second start has another one.
//   es-plain   Elasticsearch 6.8 with no TLS. This version shows an administrator the password hashes of its users in more ways than the newest one.
//
// `road` may use the indices of the rig. `elastic` is the administrator that every server has. Both have the rig's password.

const ELASTIC_IMAGES = {
  elastic9: 'elasticsearch:9.6.0@sha256:3ed9b972c2697a9de184b7f554428f568269b4fbc5c1b6cbafb3449b0f60abe8',
  elastic6: 'elasticsearch:6.8.23@sha256:deda76957c8cacc5dbf0d535fd14fe365f37d839813099bc32f26390a5e232dc',
};

const ADMIN = 'elastic';
/** Its log names every user that tries to sign in, on 6.8 as a look for that user in `.security`, and on 9.6 every request. The index `written` logs every search in it with its words. */
const CONFIG = [
  'discovery.type: single-node', 'cluster.routing.allocation.disk.threshold_enabled: false', 'xpack.security.enabled: true', 'xpack.ml.enabled: false',
  'logger.org.elasticsearch.xpack.security.authc: debug', 'logger.org.elasticsearch.action.get.TransportGetAction: trace', 'logger.org.elasticsearch.http.HttpTracer: trace',
];
const TLS = [
  'ingest.geoip.downloader.enabled: false', 'xpack.security.http.ssl.enabled: true', 'xpack.security.http.ssl.key: rig.key', 'xpack.security.http.ssl.certificate: rig.crt',
];

const ROLE = { cluster: ['monitor'], indices: [{ names: ['orders', 'written', 'keep-*'], privileges: ['all'] }] };
/** No replicas: with one node they would never be there. */
const index = (mappings, settings = {}) => ({ settings: { number_of_replicas: 0, number_of_shards: 1, ...settings }, mappings });
const LOGS_SEARCHES = { 'index.search.slowlog.threshold.query.trace': '0ms' };

/** A question of the rig's own to the server in its container; a body makes it a PUT. The login and the body go in by standard input, because arguments can be read from outside. */
const ASK = [
  'ask() { # user path [body]', String.raw`  { printf 'header = "Authorization: Basic %s"\n' "$(printf '%s' "$1:$RIG_WORD" | base64 -w0)"; [ -z "$3" ] || printf 'request = PUT\ndata = "%s"\n' "$3"; } |`,
  '    curl -sSfk -m 30 -K - -H "Content-Type: application/json" "$RIG_URL$2"', '}',
].join('\n');
/** A line of the setup: the path, a tab and the body, as curl reads it between quotes. */
const setupLine = ([path, body]) => `${path}\t${(typeof body === 'string' ? body : JSON.stringify(body)).replaceAll(/[\\"]/g, String.raw`\$&`)}`;

/** The images make no certificate by themselves, so both pairs come in the environment. The server itself starts without the password in its environment. */
const START = [
  'set -e', 'cd /usr/share/elasticsearch', 'pair=$RIG_SECOND',
  'if [ ! -e config/started ]; then', '  pair=$RIG_FIRST', '  printf "%s\\n" "$RIG_CONFIG" >> config/elasticsearch.yml', '  bin/elasticsearch-keystore create > /dev/null',
  '  printf "%s\\n" "$RIG_WORD" | bin/elasticsearch-keystore add -x -f bootstrap.password > /dev/null', ASK,
  `  (until ask ${ADMIN} "/_cluster/health?wait_for_status=yellow&timeout=1s" > /dev/null 2>&1; do sleep 1; done`,
  `   while IFS=$'\\t' read -r path body; do ask ${ADMIN} "$path" "$body" > /dev/null; done <<< "$RIG_SETUP") &`, 'fi', 'touch config/started',
  'sed -n "/BEGIN PRIVATE KEY/,/END PRIVATE KEY/p" <<< "$pair" > config/rig.key', 'sed -n "/BEGIN CERTIFICATE/,/END CERTIFICATE/p" <<< "$pair" > config/rig.crt',
  '[ "$(id -u)" != 0 ] || chown -R 1000:0 config', 'unset RIG_WORD RIG_SETUP RIG_FIRST RIG_SECOND pair', 'exec /usr/local/bin/docker-entrypoint.sh eswrapper',
].join('\n');

/** What each server is, as `dbRoadServers.cjs` starts it. */
function elasticServers(word) {
  const one = (image, { options = [], url, mappings }) => {
    const setup = [
      ['/_security/role/rig', ROLE], ['/_security/user/road', { password: word, roles: ['rig'] }], ['/orders', index(mappings)], ['/written', index(mappings, LOGS_SEARCHES)],
      ['/orders/_doc/1?refresh=true', '{"big": 9007199254740993}'],
    ].map(setupLine).join('\n');
    return {
      image, entry: 'bash', certified: true, command: ['-c', START], env: { RIG_WORD: word, RIG_CONFIG: [...CONFIG, ...options].join('\n'), RIG_URL: url, RIG_SETUP: setup, ES_JAVA_OPTS: '-Xms512m -Xmx512m' },
      up: ['bash', '-c', `${ASK}\nask road /orders/_doc/1 | grep -q 9007199254740993`],
    };
  };
  const fields = { properties: { big: { type: 'long' } } };
  return {
    es: one('elastic9', { options: TLS, url: 'https://127.0.0.1:9200', mappings: fields }),
    'es-plain': one('elastic6', { url: 'http://127.0.0.1:9200', mappings: { _doc: fields } }), // 6.8 has the type of the documents in its mappings
  };
}

module.exports = { ELASTIC_IMAGES, ADMIN, elasticServers };
