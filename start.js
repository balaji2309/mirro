// Runs the API/sync server and the AI worker as two processes in one container.
import { fork } from 'node:child_process';
let stopping = false;
const children = new Set();
function launch(file) {
  const child = fork(new URL(file, import.meta.url), { stdio: 'inherit' });
  children.add(child);
  child.on('exit', code => {
    children.delete(child);
    if (stopping) return;
    if (file === './server.js') process.exit(code || 1); // let the host restart everything
    setTimeout(() => launch(file), 2000);
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopping = true;
  children.forEach(c => c.kill());
  process.exit(0);
});
process.on('exit', () => children.forEach(c => c.kill()));
launch('./server.js');
launch('./worker.js');
