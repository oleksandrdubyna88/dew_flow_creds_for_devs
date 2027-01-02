'use strict';
// The Cassandra servers of the road rig (`dbRoadServers.cjs`, the group `cassandra`).
//
//   ca         Cassandra 5.0 that takes TLS only, with a self-signed certificate that each start makes anew.
//   ca-plain   Cassandra 4.1 with no TLS.
//
// `road` has the rig's password and is a superuser, because only such a user can read all the places that the client closes. The server's own first user makes it, from inside the container.

const CASSANDRA_IMAGES = {
  cassandra5: 'cassandra:5.0.9@sha256:f65a731d1f9cb554205ef5af05ee62b7607076b4b63e4606f52319e84b53db6f',
  cassandra4: 'cassandra:4.1.12@sha256:14f47a2ca3accdf9732342c5da22b53ca083830fcb56b6f5a5ceaec49453b789',
};

/** A name that stands twice in its settings counts as it stands last, so these are put at the end. The audit log goes to the server's own log: every login and every statement, with the user's name. */
const CONFIG = ['authenticator: PasswordAuthenticator', 'audit_logging_options:', '  enabled: true', '  logger:', '    - class_name: FileAuditLogger'].join('\n');
const TLS = ['client_encryption_options:', '  enabled: true', '  optional: false', '  keystore: /rig/server.p12', '  keystore_password: rig-store', '  store_type: PKCS12'].join('\n');

/** How many rows one partition has: one more than a page. */
const MANY = 1001;
const ONE_COPY = "with replication = {'class': 'SimpleStrategy', 'replication_factor': 1}";
const SETUP = [
  `create keyspace rig ${ONE_COPY};`, `create keyspace other ${ONE_COPY};`, 'create table rig.c (id int primary key, big bigint, long varint);', 'create table rig.written (word text primary key);', 'create table rig.days (day date primary key);',
  'create table rig.many (part int, n int, primary key (part, n));', 'create table rig.pairs (part int, a int, b int, primary key (part, a, b));', 'insert into rig.pairs (part, a, b) values (1, 1, 1);', 'insert into rig.c (id, big, long) values (1, 9007199254740993, 123456789012345678901234567890);',
].join('\n');

/** The first user signs in, which also says that the server is ready; then the tables, the rows and `road`, whose password goes in by standard input. */
const START = [
  'set -e', 'mkdir -p /rig && cd /rig', 'rm -f server.p12',
  'keytool -genkeypair -alias rig -keyalg RSA -keysize 2048 -validity 2 -dname CN=ca -ext san=dns:ca -storetype PKCS12 -keystore server.p12 -storepass rig-store 2> /dev/null', 'chown -R cassandra /rig',
  'ask() { SSL_VALIDATE=false cqlsh $RIG_ASK -u cassandra -p cassandra "$@"; }',
  'if [ ! -e started ]; then', '  printf "\\n%s\\n" "$RIG_CONFIG" >> /etc/cassandra/cassandra.yaml',
  '  (until ask -e "select key from system.local" > /dev/null 2>&1; do sleep 1; done',
  `   { printf "%s\\n" "$RIG_SETUP"; for n in $(seq ${MANY}); do echo "insert into rig.many (part, n) values (1, $n); insert into rig.pairs (part, a, b) values (1, 0, $n);"; done`,
  '     printf "create role road with password = \'%s\' and superuser = true and login = true;\\n" "$(printf "%s" "$RIG_WORD" | sed "s/\'/\'\'/g")"; } | ask && touch /rig/ready) &', 'fi',
  'touch started', 'unset RIG_WORD', 'exec docker-entrypoint.sh cassandra -f',
].join('\n');

/** The names of the files of the server's logs and data that hold the text of standard input, which is in no argument. */
const CASSANDRA_FILES_WITH = ['bash', '-c', 'nodetool flush; grep -rlaF -f - /opt/cassandra/logs/ /var/lib/cassandra/; echo "of $(find /opt/cassandra/logs/ /var/lib/cassandra/ -type f | wc -l)"'];

/** What each server is, as `dbRoadServers.cjs` starts it. One node waits for no other, and makes its first user at once. */
function cassandraServers(word) {
  const one = (image, asked, ...options) => ({
    image, entry: 'bash', command: ['-c', START], up: ['test', '-e', '/rig/ready'], upMs: 300_000,
    env: {
      RIG_WORD: word, RIG_CONFIG: [CONFIG, ...options].join('\n'), RIG_SETUP: SETUP, RIG_ASK: asked, MAX_HEAP_SIZE: '768M', HEAP_NEWSIZE: '128M',
      JVM_EXTRA_OPTS: '-Dcassandra.skip_wait_for_gossip_to_settle=0 -Dcassandra.superuser_setup_delay_ms=0',
    },
  });
  return { ca: one('cassandra5', '--ssl', TLS), 'ca-plain': one('cassandra4', '') };
}

module.exports = { CASSANDRA_IMAGES, CASSANDRA_FILES_WITH, MANY, cassandraServers };
