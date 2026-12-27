import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser } from 'playwright';

const PDF_TIMEOUT_MS = 20_000;

// Contenedores: /dev/shm chico tumba el renderer (Target crashed).
// single-process se probó: inestable (cuelga el render) — no usar.
const LAUNCH_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'];

// Freno duro por voucher: un render colgado no debe frenar la cola del outbox.
const JOB_TIMEOUT_MS = 30_000;

/**
 * Servicio de generación de PDFs usando Playwright.
 *
 * Renderiza HTML a PDF con Chromium headless.
 * Timeout: 20 segundos por voucher.
 * Browser singleton: lanzar Chromium por voucher cuesta ~1-2 s y ~200 MB;
 * se reutiliza un proceso y se relanza si se desconecta/crashea.
 */
@Injectable()
export class VoucherPdfService implements OnModuleDestroy {
  private readonly logger = new Logger(VoucherPdfService.name);
  private browserPromise: Promise<Browser> | null = null;

  async generarPdf(html: string): Promise<Buffer> {
    let timer: NodeJS.Timeout | undefined;
    const limite = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const zombie = this.browserPromise;
        this.browserPromise = null;
        void zombie?.then((b) => b.close()).catch(() => {});
        reject(new Error(`Timeout generando PDF (${JOB_TIMEOUT_MS / 1000} s)`));
      }, JOB_TIMEOUT_MS);
    });
    try {
      return await Promise.race([this.renderizar(html), limite]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async renderizar(html: string): Promise<Buffer> {
    let browser: Browser;
    try {
      browser = await this.obtenerBrowser();
    } catch (error) {
      this.logger.error(`No se pudo lanzar Chromium: ${error}`);
      throw error;
    }

    const page = await browser.newPage();
    try {
      page.setDefaultTimeout(PDF_TIMEOUT_MS);
      await page.setContent(html, { waitUntil: 'load' });

      const pdf = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
      });

      return Buffer.from(pdf);
    } catch (error) {
      this.logger.error(`Error generando PDF: ${error}`);
      if (!browser.isConnected()) this.browserPromise = null;
      throw error;
    } finally {
      await page.close().catch(() => {});
    }
  }

  private obtenerBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      this.browserPromise = chromium
        .launch({ headless: true, args: LAUNCH_ARGS, logger: this.pwLogger })
        .then((browser) => {
          this.logger.log('Chromium listo');
          browser.on('disconnected', () => {
            this.browserPromise = null;
          });
          return browser;
        })
        .catch((error) => {
          this.browserPromise = null;
          throw error;
        });
    }
    return this.browserPromise;
  }

  // Reenvía stdout/stderr del proceso Chromium al log: diagnóstico de Target crashed.
  private readonly pwLogger = {
    isEnabled: (name: string) => name === 'browser',
    log: (name: string, severity: string, message: string | Error) => {
      const line = `Chromium: ${String(message).trimEnd()}`;
      if (severity === 'error') this.logger.error(line);
      else if (severity === 'warning') this.logger.warn(line);
      else this.logger.verbose(line);
    },
  };

  async onModuleDestroy() {
    const browser = this.browserPromise ? await this.browserPromise.catch(() => null) : null;
    this.browserPromise = null;
    if (browser?.isConnected()) await browser.close();
  }
}
