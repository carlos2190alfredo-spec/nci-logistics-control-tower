/**
 * Una sola pasada a la vez. Lo que se pide mientras corre se hace al terminar, no se descarta: así la foto capturada
 * durante una subida no espera al próximo intervalo. Quien pide recibe la promesa que incluye esa pasada extra.
 */
export function createCoalescer() {
  let running: Promise<void> | null = null;
  let next: (() => Promise<void>) | null = null;
  return function run(task: () => Promise<void>): Promise<void> {
    next = task;
    running ??= (async () => {
      try {
        while (next) {
          const current = next;
          next = null;
          await current();
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };
}
