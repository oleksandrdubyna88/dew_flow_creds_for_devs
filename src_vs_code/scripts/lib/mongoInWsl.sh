#!/bin/bash
# The servers of `bridged-mongo-windows-itest.cjs`, inside the WSL distribution, as root and in the foreground: an OpenSSH server and two MongoDB, `mo` (TLS only, a self-signed
# certificate) and `mo-plain` (no TLS). They end when standard input ends, and this script removes its folder.
#
#   mongoInWsl.sh <mongod> <setup.cjs> <port of sshd> <port of mo> <port of mo-plain>
#
# Standard input, a line each: the database password; the public key that may sign in. Standard output: `HOSTKEY <key>`, then `READY`, or `FAILED <why>`.
# After `READY` a line `log mo` or `log mo-plain` prints that server's log and then `END`. The end of the input ends the servers.
set -u
mongod=$1 setup=$(realpath "$2") ssh_port=$3 tls_port=$4 plain_port=$5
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
ready "$ssh_port" || fail 'the OpenSSH server did not start'

echo "HOSTKEY $(cut -d' ' -f1,2 host.pub)"
echo 'READY'
# `log <name>` prints that server's log; the end of the input ends everything.
while IFS= read -r order; do
  case $order in
    'log mo' | 'log mo-plain') cat "$dir/${order#log }.log" ;;
  esac
  echo 'END'
done
