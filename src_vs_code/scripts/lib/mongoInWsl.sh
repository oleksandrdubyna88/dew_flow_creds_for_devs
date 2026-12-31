#!/bin/bash
# The servers of `bridged-mongo-windows-itest.cjs`, inside the WSL distribution, as root and in the foreground: an OpenSSH server, two MongoDB, `mo` (TLS only, a self-signed
# certificate) and `mo-plain` (no TLS), and two Redis, `re` and `re-plain`, the same way. They end when standard input ends, and this script removes its folder.
#
#   mongoInWsl.sh <mongod> <setup.cjs> <port of sshd> <port of mo> <port of mo-plain> <port of re> <port of re-plain>
#
# Standard input, a line each: the database password; the public key that may sign in. Standard output: `HOSTKEY <key>`, then `READY`, or `FAILED <why>`.
# After `READY` a line `log <server>` prints that server's log, or the `ACL LOG` of a Redis, and then `END`. The end of the input ends the servers.
set -u
mongod=$1 setup=$(realpath "$2") ssh_port=$3 tls_port=$4 plain_port=$5 redis_tls_port=$6 redis_port=$7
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
ready "$ssh_port" || fail 'the OpenSSH server did not start'

echo "HOSTKEY $(cut -d' ' -f1,2 host.pub)"
echo 'READY'
# `log <name>` prints that server's log; the end of the input ends everything.
while IFS= read -r order; do
  case $order in
    'log mo' | 'log mo-plain') cat "$dir/${order#log }.log" ;;
    'log re' | 'log re-plain') redis "${order#log }" --user road acl log ;;
  esac
  echo 'END'
done
