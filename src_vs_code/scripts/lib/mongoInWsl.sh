#!/bin/bash
# The servers of `bridged-mongo-windows-itest.cjs`, inside the WSL distribution, as root and in the foreground: an OpenSSH server, two MongoDB, `mo` (TLS only, a self-signed
# certificate) and `mo-plain` (no TLS), two Redis, `re` and `re-plain`, the same way, one ClickHouse that is both `ch` (its port with TLS) and `ch-plain` (its port without), and two scripts: one in the place of an Elasticsearch, `es-plain` (`elasticScripted.cjs` beside <setup.cjs>), and one in the place of a Cassandra, `ca-scripted` (`dbRoadCassandraScripted.cjs` beside it). They end when standard input ends, and this script removes its folder.
#
#   mongoInWsl.sh <mongod> <setup.cjs> <clickhouse> <port of sshd> <port of mo> <port of mo-plain> <port of re> <port of re-plain> <port of ch> <port of ch-plain> <port for the rig's own ClickHouse client> <port of es-plain> <port of ca-scripted>
#
# Standard input, a line each: the database password; the public key that may sign in. Standard output: `HOSTKEY <key>`, then `READY`, or `FAILED <why>`.
# After `READY` a line `log <server>` prints that server's log, or the `ACL LOG` of a Redis, and then `END`; `tables <server>` prints the log tables of a ClickHouse. The end of the input ends the servers.
set -u
mongod=$1 setup=$(realpath "$2") clickhouse=$3 ssh_port=$4 tls_port=$5 plain_port=$6 redis_tls_port=$7 redis_port=$8 house_tls_port=$9 house_port=${10} house_own_port=${11} elastic_port=${12}
cassandra_port=${13}
IFS= read -r word
IFS= read -r authorized
dir=$(mktemp -d /tmp/testsToDelete-creds-mongo-XXXXXX) || exit 1
started=()
finish() {
  for pid in "${started[@]}"; do kill "$pid" 2> /dev/null; done
  wait
  rm -rf -- "$dir"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
fail() {
  echo "FAILED $1"
  tail -c 600 "$dir"/*.log 2> /dev/null
  exit 1
}
chmod 755 "$dir"
cd "$dir" || exit 1

ssh-keygen -q -t ed25519 -N '' -f host || fail 'the host key was not made'
printf '%s\n' "$authorized" > authorized
printf '%s\n' "Port $ssh_port" 'ListenAddress 127.0.0.1' "HostKey $dir/host" "AuthorizedKeysFile $dir/authorized" 'StrictModes no' 'UsePAM no' 'PasswordAuthentication no' \
  'PermitRootLogin prohibit-password' 'MaxStartups 300' "PidFile $dir/sshd.pid" > config
mkdir -p /run/sshd
/usr/sbin/sshd -D -e -f "$dir/config" 2> sshd.log &
started+=("$!")

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=creds-rig-mongo -addext subjectAltName=DNS:creds-rig-mongo -keyout server.key -out server.crt 2> /dev/null || fail 'the certificate was not made'
cat server.key server.crt > server.pem

# Each starts without a login for its users to be made, and again as the leg meets it.
serve() { # name port options...
  local name=$1 port=$2
  shift 2
  mkdir -p "data-$name"
  "$mongod" --bind_ip 127.0.0.1 --port "$port" --dbpath "$dir/data-$name" --unixSocketPrefix "$dir" --logpath "$dir/$name.log" --logappend "$@" > /dev/null &
  last=$!
}
ready() { # port
  local at
  for ((at = 0; at < 120; at += 1)); do
    (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null && return 0
    sleep 0.25
  done
  return 1
}
bring() { # name port options...
  local name=$1 port=$2
  shift 2
  serve "$name" "$port"
  started+=("$last")
  ready "$port" || fail "$name did not start"
  printf '%s\n' "$word" | node "$setup" "$port" || fail "$name got no users"
  kill "$last" && wait "$last"
  serve "$name" "$port" --auth "$@"
  started+=("$last")
  ready "$port" || fail "$name did not start again"
}
bring mo "$tls_port" --tlsMode requireTLS --tlsCertificateKeyFile "$dir/server.pem" --tlsCAFile "$dir/server.crt" --tlsAllowConnectionsWithoutCertificates
bring mo-plain "$plain_port"

# The password goes in by standard input and the environment, never in an argument.
export REDISCLI_AUTH=$word
redis() { # name command...
  local ask=(-p "$redis_port")
  [ "$1" = re ] && ask=(-p "$redis_tls_port" --tls --insecure)
  shift
  redis-cli "${ask[@]}" --no-auth-warning "$@"
}
bring_redis() { # name options...
  local name=$1
  shift
  redis-server --bind 127.0.0.1 --save '' --dir "$dir" --logfile "$dir/$name.log" "$@" > /dev/null &
  started+=("$!")
  local at
  for ((at = 0; at < 120; at += 1)); do
    [ "$(REDISCLI_AUTH='' redis "$name" ping 2> /dev/null)" = PONG ] && break
    sleep 0.25
  done
  printf '>%s' "$word" | REDISCLI_AUTH='' redis "$name" -x acl setuser road on '~*' '&*' '+@all' > /dev/null || fail "$name got no user"
  REDISCLI_AUTH='' redis "$name" set big 9007199254740993 > /dev/null
  REDISCLI_AUTH='' redis "$name" acl setuser default off > /dev/null
  [ "$(redis "$name" --user road get big)" = 9007199254740993 ] || fail "$name does not know its user"
}
bring_redis re --port 0 --tls-port "$redis_tls_port" --tls-cert-file "$dir/server.pem" --tls-key-file "$dir/server.pem" --tls-ca-cert-file "$dir/server.crt" --tls-auth-clients no
bring_redis re-plain --port "$redis_port"

# Everything it does is logged, so that a password in a log would be seen. Its users' file holds a hash, and its client takes the password from the environment.
house="$dir/clickhouse"
mkdir -p "$house"
printf '%s' "<clickhouse><logger><level>trace</level><log>$dir/ch.log</log></logger><listen_host>127.0.0.1</listen_host>
<http_port>$house_port</http_port><https_port>$house_tls_port</https_port><tcp_port>$house_own_port</tcp_port>
<openSSL><server><certificateFile>$dir/server.pem</certificateFile><privateKeyFile>$dir/server.pem</privateKeyFile><verificationMode>none</verificationMode></server></openSSL>
<path>$house/data/</path><tmp_path>$house/tmp/</tmp_path><user_files_path>$house/files/</user_files_path><format_schema_path>$house/schemas/</format_schema_path>
<query_log><database>system</database><table>query_log</table></query_log><text_log><database>system</database><table>text_log</table><level>trace</level></text_log>
<session_log><database>system</database><table>session_log</table></session_log>
<users_config>$house/users.xml</users_config></clickhouse>" > "$house/config.xml"
printf '%s' "<clickhouse><profiles><default/></profiles><quotas><default/></quotas><users><road>
<password_sha256_hex>$(printf '%s' "$word" | sha256sum | cut -d' ' -f1)</password_sha256_hex><networks><ip>127.0.0.1</ip></networks><profile>default</profile><quota>default</quota>
</road></users></clickhouse>" > "$house/users.xml"
ask_house() { # query; an INSERT would wait for rows from this script's input, which is the orders
  CLICKHOUSE_USER=road CLICKHOUSE_PASSWORD=$word "$clickhouse" client --host 127.0.0.1 --port "$house_own_port" --multiquery -q "$1" < /dev/null
}
CLICKHOUSE_WATCHDOG_ENABLE=0 "$clickhouse" server --config-file="$house/config.xml" > /dev/null 2>&1 &
started+=("$!")
ready "$house_own_port" || fail 'ClickHouse did not start'
ask_house 'create database rig; create table rig.c (id UInt8, big UInt64) engine = MergeTree order by id; create table rig.written (word String) engine = MergeTree order by word;
  insert into rig.c values (1, 9007199254740993)' || fail 'ClickHouse got no tables'
house_tables() {
  local table
  ask_house 'system flush logs'
  for table in query_log text_log session_log; do
    echo "TABLE $table"
    ask_house "select * from system.$table format TSV"
  done
}
printf '%s\n' "$word" | node "$(dirname "$setup")/elasticScripted.cjs" "$elastic_port" > es-plain.log 2>&1 &
started+=("$!")
ready "$elastic_port" || fail 'the script of Elasticsearch did not start'

printf '%s\n' "$word" | node "$(dirname "$setup")/dbRoadCassandraScripted.cjs" "$cassandra_port" > ca-scripted.log 2>&1 &
started+=("$!")
ready "$cassandra_port" || fail 'the scripted Cassandra did not start'
ready "$ssh_port" || fail 'the OpenSSH server did not start'

echo "HOSTKEY $(cut -d' ' -f1,2 host.pub)"
echo 'READY'
# `log <name>` prints that server's log; the end of the input ends everything.
while IFS= read -r order; do
  case $order in
    'log mo' | 'log mo-plain' | 'log es-plain' | 'log ca-scripted') cat "$dir/${order#log }.log" ;;
    'log re' | 'log re-plain') redis "${order#log }" --user road acl log ;;
    'log ch' | 'log ch-plain') cat "$dir/ch.log" ;;
    'tables ch' | 'tables ch-plain') house_tables ;;
  esac
  echo 'END'
done
