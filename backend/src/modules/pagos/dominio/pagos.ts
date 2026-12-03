import { ErrorAplicacion } from '../../../shared/dominio/error-aplicacion';
import type { Transaccion } from '../../../shared/dominio/transaccion';

export class ErrorPago extends ErrorAplicacion {}

export type EstadoIntento = 'PROCESANDO' | 'APROBADO' | 'RECHAZADO' | 'DESCONOCIDO';
export interface IntentoPago {
  id: string; reservaId: string; importeCentimos: number; moneda: 'PEN'; estado: EstadoIntento;
  codigo: string | null; reembolsoPendiente: boolean; creadoEn: string;
}
export type ResultadoPago =
  | { estado: 'aprobado'; referencia: string }
  | { estado: 'rechazado'; codigo: string }
  | { estado: 'desconocido' };
export interface CargoExterno { referencia: string; intentoId: string | null; importeCentimos: number; moneda: string; exitoso: boolean }
/** Quien paga, tal como lo pide un checkout peruano: nombre, documento y celular. */
export interface Pagador { nombres: string; apellidos: string; documentoTipo: 'DNI' | 'CE'; documentoNumero: string; celular: string }
export interface SolicitudCobro { intentoId: string; reservaId: string; importeCentimos: number; moneda: 'PEN'; tokenId: string; email: string; descripcion: string; pagador: Pagador | null }
/** Pasarela externa. Un timeout o una respuesta ambigua es 'desconocido', nunca un rechazo. */
export interface ProcesadorPagos {
  cobrar(cobro: SolicitudCobro): Promise<ResultadoPago>;
  consultar(referencia: string): Promise<CargoExterno | null>;
  buscarPorIntento(intento: { id: string; importeCentimos: number }): Promise<CargoExterno | null>;
}
export interface IdentidadPagos { resolver(token: string): Promise<{ id: string; email: string }> }
/**
 * Reserva bloqueada dentro de una transacción abierta por Reservas. Pagos escribe en ella solo sus
 * tablas; el estado de la reserva, su bloqueo y sus eventos los cambia Reservas con estas operaciones.
 */
export interface ReservaEnPago {
  tx: Transaccion; id: string; clienteId: string; titulo: string; importePagable: number | null;
  registrarPago(intentoId: string, importeCentimos: number): Promise<void>;
  registrarPagoTardio(intentoId: string): Promise<void>;
}
export interface ReservasDePago {
  conReserva<T>(id: string, actorId: string | null, operar: (reserva: ReservaEnPago) => Promise<T>): Promise<T>;
  visible(id: string, actorId: string): Promise<boolean>;
}
export interface RepositorioPagos {
  prepararPago(reservaId: string, actorId: string, clave: string, huella: string, pagador: Pagador | null): Promise<{ intento: IntentoPago; repetido: boolean; titulo: string }>;
  rechazarPago(intentoId: string, codigo: string): Promise<IntentoPago | null>;
  marcarPagoDesconocido(intentoId: string): Promise<IntentoPago | null>;
  aprobarPago(intentoId: string, referencia: string): Promise<IntentoPago | null>;
  pagosDe(reservaId: string, actorId: string): Promise<IntentoPago[] | null>;
  pagoPorId(intentoId: string): Promise<IntentoPago | null>;
  pagosPorConciliar(procesandoMs: number, limite: number): Promise<IntentoPago[]>;
  eventoPasarelaRegistrado(proveedor: string, eventoId: string): Promise<boolean>;
  registrarEventoPasarela(proveedor: string, eventoId: string): Promise<void>;
}

function objeto(value: unknown, campos: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !campos.includes(k))) throw new ErrorPago('ENTRADA_INVALIDA', 400, 'Revisa los datos de la solicitud.');
  return value as Record<string, unknown>;
}
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new ErrorPago('ENTRADA_INVALIDA', 400, 'Identificador inválido.');
  return value.toLowerCase();
}

/** Token de un solo uso del checkout de Culqi, de tarjeta (tkn_) o Yape (ype_); solo de prueba: la pasarela está acordada únicamente para sandbox. */
export function entradaPago(value: unknown): { tokenId: string; pagador: Pagador | null } {
  const d = objeto(value, ['tokenId', 'pagador']);
  if (typeof d.tokenId !== 'string' || !/^(tkn|ype)_test_[A-Za-z0-9_-]{1,120}$/.test(d.tokenId)) throw new ErrorPago('TOKEN_INVALIDO', 400, 'No se pudo leer el pago. Inténtalo de nuevo.');
  return { tokenId: d.tokenId, pagador: d.pagador === undefined || d.pagador === null ? null : entradaPagador(d.pagador) };
}

const NOMBRE = /^[\p{L}][\p{L}' .-]{1,59}$/u;
const invalido = (mensaje: string): never => { throw new ErrorPago('PAGADOR_INVALIDO', 400, mensaje); };
/** Datos del pagador: nombres y apellidos con letras, DNI de 8 dígitos o carné de extranjería de 9 a 12, y celular peruano. */
export function entradaPagador(value: unknown): Pagador {
  const d = objeto(value, ['nombres', 'apellidos', 'documentoTipo', 'documentoNumero', 'celular']);
  const limpiar = (v: unknown) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  const nombres = limpiar(d.nombres), apellidos = limpiar(d.apellidos);
  if (!NOMBRE.test(nombres)) invalido('Escribe tus nombres como figuran en tu documento.');
  if (!NOMBRE.test(apellidos)) invalido('Escribe tus apellidos como figuran en tu documento.');
  if (d.documentoTipo !== 'DNI' && d.documentoTipo !== 'CE') invalido('Elige DNI o carné de extranjería.');
  const documentoTipo = d.documentoTipo as 'DNI' | 'CE', documentoNumero = limpiar(d.documentoNumero).toUpperCase();
  if (documentoTipo === 'DNI' && !/^\d{8}$/.test(documentoNumero)) invalido('El DNI tiene 8 dígitos.');
  if (documentoTipo === 'CE' && !/^[A-Z0-9]{9,12}$/.test(documentoNumero)) invalido('El carné de extranjería tiene de 9 a 12 caracteres.');
  const celular = /^(?:\+?51)?(9\d{8})$/.exec(limpiar(d.celular).replace(/[\s-]/g, ''))?.[1] ?? invalido('Escribe un celular de Perú de 9 dígitos que empiece con 9.');
  return { nombres, apellidos, documentoTipo, documentoNumero, celular };
}
export function claveIdempotencia(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(value)) throw new ErrorPago('CLAVE_REQUERIDA', 400, 'Falta la clave del pago. Recarga antes de continuar.');
  return value;
}
