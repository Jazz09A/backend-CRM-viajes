import type { IncomingMessage, Server as HttpServer } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer } from 'ws';

/**
 * Dispatcher único de WebSockets por ruta (spec 11).
 *
 * Fastify no enruta el evento `upgrade` del servidor HTTP crudo, y cada
 * `WebSocketServer` con la opción `server` rechaza con 400 cualquier
 * upgrade de una ruta que no es la suya — dos gateways montados así se
 * romperían entre sí. Aquí se monta **un solo** listener `upgrade` que
 * reparte por pathname a servidores `ws` con `noServer: true`; las rutas
 * que nadie reclama se destruyen.
 */

const porRuta = new Map<string, WebSocketServer>();
let montado = false;

/**
 * Monta (o devuelve si ya existe) el servidor WebSocket de una ruta sobre
 * el servidor HTTP compartido. La primera llamada instala el dispatcher.
 */
export function montarWsPorRuta(httpServer: HttpServer, ruta: string): WebSocketServer {
  const existente = porRuta.get(ruta);
  if (existente) return existente;

  const wss = new WebSocketServer({ noServer: true });
  porRuta.set(ruta, wss);

  if (!montado) {
    montado = true;
    httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      const servidor = porRuta.get(pathname);
      if (servidor) {
        servidor.handleUpgrade(req, socket, head, (ws) => servidor.emit('connection', ws, req));
      } else {
        socket.destroy();
      }
    });
  }
  return wss;
}

/** Retira la ruta del dispatcher y cierra su servidor (apagado ordenado). */
export function desmontarWsPorRuta(ruta: string): void {
  const wss = porRuta.get(ruta);
  if (!wss) return;
  porRuta.delete(ruta);
  wss.close();
}
