// Avvio della demo: server nel browser, fetch ed EventSource reindirizzati, poi l'app normale
import { startDemoServer } from './server';

const status = document.getElementById('boot');

async function boot() {
  const server = await startDemoServer();

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    if (url.pathname.startsWith('/api/')) {
      // piccolo ritardo: l'interfaccia mostra gli stati di caricamento come con un server vero
      await new Promise((r) => setTimeout(r, 60));
      return server.handle(url, init);
    }
    return realFetch(input, init);
  };

  // EventSource fittizio: aggiornamenti "live" da questa e dalle altre schede
  class DemoEventSource {
    private handlers = new Map<string, Set<(e: Event) => void>>();
    private off: () => void;
    constructor(_url: string) {
      this.off = server.subscribe((version) => this.emit('change', version));
      setTimeout(() => {
        this.emit('open');
        this.emit('change', server.version());
      }, 0);
    }
    private emit(type: string, version?: number) {
      const e = version === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify({ version }) });
      for (const h of this.handlers.get(type) ?? []) h(e);
    }
    addEventListener(type: string, h: (e: Event) => void) {
      if (!this.handlers.has(type)) this.handlers.set(type, new Set());
      this.handlers.get(type)?.add(h);
    }
    close() {
      this.off();
    }
  }
  (window as unknown as { EventSource: unknown }).EventSource = DemoEventSource;
  // la pagina pubblicata ignora le finestre di conferma del browser
  window.confirm = () => true;

  await import('../src/main');
  status?.remove();
}

boot().catch((err: unknown) => {
  console.error(err);
  if (status) status.textContent = `Avvio della demo non riuscito: ${String(err)}`;
});
