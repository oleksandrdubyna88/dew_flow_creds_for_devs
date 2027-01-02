import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReattachLine } from '../reattachLine';

/** #470: the only lines that run by themselves after a restart. A wrong yes runs a command nobody asked for. */

const ATTACH = [
  'tmux attach',
  '  tmux a -t work ',
  'tmux attach-session -d -t "my work"',
  "tmux attach -t '=api'",
  'tmux -u -L other attach -t робота',
  'tmux new -A -s api',
  'tmux new-session -AD -sapi -c /srv/api -x 200 -y 50',
  'ssh -t root@host.example tmux new -A -s api',
  'ssh -tt -p 2222 -i /keys/key -J jump -- host tmux attach',
  "ssh -t host 'tmux attach -t api'",
];

const OTHER = [
  '',
  'tmux',
  'tmux ls',
  'tmux kill-server',
  'tmux send-keys -t api reboot',
  'tmux new',
  'tmux new -A',
  'tmux new -s api',
  'tmux new -A -s api -d',
  'tmux new -A -s api reboot',
  'tmux new -A -s api "rm -r data"',
  'tmux attach -x -t api',
  'tmux attach -t',
  'tmux attach -t -d',
  'tmux attach -t api extra',
  'tmux -f /tmp/conf attach',
  'tmux -c reboot attach',
  'tmux attach; reboot',
  'tmux attach && reboot',
  'tmux attach | sh',
  'tmux attach -t $(reboot)',
  'tmux attach -t `reboot`',
  'tmux attach -t "#(reboot)"',
  'tmux attach -t a\\;b',
  'tmux attach -t api\nreboot',
  'tmux attach\t-t api',
  'tmux attach -t "a',
  "tmux attach -t a'b'",
  'tmux attach -t @a',
  '/usr/bin/tmux attach',
  'sudo tmux attach',
  'TERM=xterm tmux attach',
  'wsl tmux attach',
  'ssh host',
  'ssh host reboot',
  'ssh -o ProxyCommand=reboot host tmux attach',
  'ssh -F /tmp/conf host tmux attach',
  'ssh -A host tmux attach',
  'ssh -L 80:a:80 host tmux attach',
  'ssh host ssh other tmux attach',
  'ssh host "tmux attach; reboot"',
  "ssh host tmux new -A -s 'api reboot'",
];

test('only a line that does nothing but attach to a tmux session is a re-attach', () => {
  assert.deepEqual(ATTACH.filter((line) => !isReattachLine(line)), []);
  assert.deepEqual(OTHER.filter(isReattachLine), []);
});
