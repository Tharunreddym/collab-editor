const TIME_LIMIT_MS = 3000;

/**
 * Runs JavaScript that anyone in the room may have written, so it must not reach this page.
 * The frame has its own empty origin (no cookies, no storage, no access to our token) and no network.
 * Inside it a worker does the running, so an endless loop can be stopped.
 */
const FRAME = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:">
<script>
const work = \`
  const show = (v) => { if (typeof v === 'string') return v; if (v instanceof Error) return String(v); try { return JSON.stringify(v) ?? String(v) } catch { return String(v) } };
  let left = 500;
  const print = (prefix) => (...a) => { if (left-- > 0) postMessage({ line: prefix + a.map(show).join(' ') }) };
  console.log = console.info = console.debug = print(''); console.warn = print('Warning: '); console.error = print('Error: ');
  onmessage = async ({ data }) => {
    try { await (0, eval)('(async () => {' + data + '\\\\n})()'); postMessage({ done: true }) }
    catch (e) { postMessage({ failed: String(e) }) }
  };\`;
onmessage = ({ data, ports: [port] }) => {
  const worker = new Worker(URL.createObjectURL(new Blob([work])));
  const stop = (m) => { worker.terminate(); port.postMessage(m) };
  const timer = setTimeout(() => stop({ failed: 'Stopped after ${TIME_LIMIT_MS / 1000} seconds' }), ${TIME_LIMIT_MS});
  worker.onmessage = ({ data: m }) => { if (m.line !== undefined) port.postMessage(m); else { clearTimeout(timer); stop(m) } };
  worker.onerror = (e) => { clearTimeout(timer); stop({ failed: e.message }) };
  worker.postMessage(data);
};
</script>`;

export function runJavaScript(code) {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.hidden = true;
    frame.srcdoc = FRAME;
    const lines = [];
    const { port1, port2 } = new MessageChannel();
    const finish = (ok, last) => {
      clearTimeout(guard);
      frame.remove();
      port1.close();
      if (last) lines.push(last);
      resolve({ ok, output: lines.join('\n') || 'Ran without output' });
    };
    const guard = setTimeout(() => finish(false, 'The code did not answer'), TIME_LIMIT_MS + 2000);
    port1.onmessage = ({ data }) => {
      if (data.line !== undefined) lines.push(data.line);
      else finish(!data.failed, data.failed);
    };
    frame.onload = () => frame.contentWindow.postMessage(code, '*', [port2]);
    document.body.append(frame);
  });
}
