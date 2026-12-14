import { InitialSchema1794026342820 } from './1794026342820-InitialSchema';
import { PuntoSalida1794026342821 } from './1794026342821-PuntoSalida';
import { PuntoSalidaSeleccionable1794026342822 } from './1794026342822-PuntoSalidaSeleccionable';
import { PasajeroDocumentoImagen1794026342823 } from './1794026342823-PasajeroDocumentoImagen';
import { PagoNaceAprobado1794026342824 } from './1794026342824-PagoNaceAprobado';
import { EdadesInfanteGratis1794026342825 } from './1794026342825-EdadesInfanteGratis';
import { TourDocumento1794026342826 } from './1794026342826-TourDocumento';
import { PagoRecibo1794026342827 } from './1794026342827-PagoRecibo';
import { OtpCorreoVerificado1794026342828 } from './1794026342828-OtpCorreoVerificado';
import { AppLog1796753478711 } from './1796753478711-AppLog';
import { UsuarioDebeCambiarPassword1796790000000 } from './1796790000000-UsuarioDebeCambiarPassword';
import { TourCenas1797012687319 } from './1797012687319-TourCenas';
import { UnidadPrecioTour1797213297690 } from './1797213297690-UnidadPrecioTour';
import { PasajeroRolCobro1797251367315 } from './1797251367315-PasajeroRolCobro';

/**
 * Migraciones versionadas (spec: producción usa migraciones, no synchronize).
 * `synchronize` queda sólo para sqlite en desarrollo.
 *
 * Al generar una migración nueva con el CLI, agrégala aquí para que
 * `dist/database/migrate.js` (Dockerfile) la aplique en el arranque.
 */
export const MIGRATIONS = [
  InitialSchema1794026342820,
  PuntoSalida1794026342821,
  PuntoSalidaSeleccionable1794026342822,
  PasajeroDocumentoImagen1794026342823,
  PagoNaceAprobado1794026342824,
  EdadesInfanteGratis1794026342825,
  TourDocumento1794026342826,
  PagoRecibo1794026342827,
  OtpCorreoVerificado1794026342828,
  AppLog1796753478711,
  UsuarioDebeCambiarPassword1796790000000,
  TourCenas1797012687319,
  UnidadPrecioTour1797213297690,
  PasajeroRolCobro1797251367315,
];
