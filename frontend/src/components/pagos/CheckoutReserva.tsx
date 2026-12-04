'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Icono from '@/components/descubrimiento/Icono';
import { apiJson, ErrorApi } from '@/lib/api/http';
import { dinero, fechaReserva, type SolicitudReserva } from '@/lib/api/reservas';
import type { Usuario } from '@/lib/api/usuarios';
import { EstadoPago, importePendiente, useConfiguracionPagos, usePagoCulqi, type MetodoEnLinea, type Pagador } from './PagoEnLinea';
import BoletaPago from './BoletaPago';
import styles from './checkout.module.css';

type Metodo = MetodoEnLinea | 'efectivo';
type Estado = { tipo: 'cargando' } | { tipo: 'error'; mensaje: string; sesion: boolean } | { tipo: 'listo'; reserva: SolicitudReserva; usuario: Usuario; imagen: string | null };

const metodos: { id: Metodo; nombre: string; detalle: string }[] = [
  { id: 'tarjeta', nombre: 'Tarjeta', detalle: 'Visa o Mastercard' },
  { id: 'yape', nombre: 'Yape', detalle: 'Desde tu celular' },
  { id: 'efectivo', nombre: 'Efectivo', detalle: 'Al proveedor' },
];

/** Propuesta inicial desde la cuenta: con tres o más palabras, las dos últimas se toman como apellidos. */
function pagadorInicial(u: Usuario): Pagador {
  const partes = u.nombre.trim().split(/\s+/), corte = partes.length >= 3 ? partes.length - 2 : Math.min(1, partes.length);
  return { nombres: partes.slice(0, corte).join(' '), apellidos: partes.slice(corte).join(' '), documentoTipo: 'DNI', documentoNumero: '', celular: u.whatsapp?.replace(/^\+51/, '') ?? '' };
}

function Logo({ metodo }: { metodo: Metodo }) {
  if (metodo === 'tarjeta') return <span className={styles.logoTarjeta} aria-hidden="true"><i/><i/><b>VISA</b></span>;
  if (metodo === 'yape') return <span className={styles.logoYape} aria-hidden="true">yape</span>;
  return <span className={styles.logoEfectivo} aria-hidden="true">S/</span>;
}

/** Página de pago de una reserva: datos, reserva y método a la izquierda; resumen y pago a la derecha. */
export default function CheckoutReserva({ id }: { id: string }) {
  const router = useRouter();
  const config = useConfiguracionPagos();
  const [estado, setEstado] = useState<Estado>({ tipo: 'cargando' });
  const [metodo, setMetodo] = useState<Metodo>('tarjeta');
  const [resumenAbierto, setResumenAbierto] = useState(false);
  const [aviso, setAviso] = useState('');
  const [pagador, setPagador] = useState<Pagador | null>(null);

  const cargar = useCallback(async () => {
    try {
      const [reserva, usuario] = await Promise.all([apiJson<SolicitudReserva>('/reservas/' + encodeURIComponent(id)), apiJson<Usuario>('/usuarios/me')]);
      const publicacion = await apiJson<{ imagen: string | null }>('/publicaciones/' + encodeURIComponent(reserva.publicacionId)).catch(() => null);
      setEstado({ tipo: 'listo', reserva, usuario, imagen: publicacion?.imagen ?? null });
      setPagador(p => p ?? pagadorInicial(usuario));
      return reserva;
    } catch (e) {
      const sesion = e instanceof ErrorApi && e.status === 401;
      setEstado({ tipo: 'error', sesion, mensaje: sesion ? 'Inicia sesión para pagar tu reserva.' : e instanceof ErrorApi && e.status === 404 ? 'Esta reserva no está disponible.' : 'No pudimos cargar tu reserva. Intenta nuevamente.' });
      return null;
    }
  }, [id]);
  useEffect(() => { void cargar(); }, [cargar]);

  const reserva = estado.tipo === 'listo' ? estado.reserva : null;
  const importe = reserva ? importePendiente(reserva) : null;
  // Al aprobarse, la recarga muestra la constancia de pago en lugar del formulario.
  const { pagar, procesando, error } = usePagoCulqi(id, importe ?? 0, config?.llavePublica ?? null, async () => { await cargar(); });

  if (estado.tipo === 'cargando') return <div className={styles.pagina}><p className={styles.cargando} role="status">Cargando tu reserva…</p></div>;
  if (estado.tipo === 'error') return <div className={styles.pagina}><div className={styles.vacio}><h1>Pagar reserva</h1><p role="alert">{estado.mensaje}</p>{estado.sesion ? <Link className="button primary" href="/ingresar">Iniciar sesión</Link> : <Link className="button outline" href="/reservas">Volver a mis reservas</Link>}</div></div>;

  const { reserva: s, usuario, imagen } = estado;
  if (s.participacion === 'cliente' && s.ultimoPago?.estado === 'APROBADO' && !s.ultimoPago.reembolsoPendiente) return <BoletaPago reserva={s} cliente={usuario.nombre}/>;
  const servicio = s.snapshot.tipo === 'servicio';
  const acordada = s.cotizaciones?.find(c => c.respuesta?.decision === 'ACEPTADA');
  const enLinea = config?.disponible && config.llavePublica;

  const enLineaElegido = metodo !== 'efectivo';
  const dni = (pagador?.documentoTipo ?? 'DNI') === 'DNI';
  const cambiar = (c: Partial<Pagador>) => { setAviso(''); setPagador(p => p && { ...p, ...c }); };
  const avisarDatos = () => setAviso('Revisa los datos de quien paga: nombres, apellidos, documento y celular.');

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setAviso('');
    if (metodo === 'efectivo') { router.push('/reservas'); return; }
    if (pagador) void pagar(metodo, pagador);
  }

  const resumen = <>
    <div className={styles.imagen}>{imagen ? <Image src={imagen} alt="" width={320} height={240} priority/> : <Icono nombre={servicio ? 'hammer' : 'drill'} size={56}/>}</div>
    <h3 className={styles.producto}>{s.snapshot.titulo}</h3>
    <p className={styles.meta}><span>{servicio ? 'Oficio' : 'Herramienta'}</span>Por {s.snapshot.proveedor}</p>
    <dl className={styles.lineas}>
      {!servicio && s.condiciones && <><div><dt>Tarifa diaria</dt><dd>{dinero(s.condiciones.tarifaCentimos)}</dd></div><div><dt>Días</dt><dd>{s.condiciones.dias}</dd></div></>}
      {servicio && acordada && <div><dt>Cotización aceptada</dt><dd>{dinero(acordada.importeCentimos)}</dd></div>}
      <div><dt>Cargo por servicio</dt><dd className={styles.gratis}>Gratis</dd></div>
    </dl>
  </>;

  return <div className={styles.pagina}>
    <div className={styles.columnas}>
      <header className={styles.cabecera}><Link href="/reservas" className={styles.volver} aria-label="Volver a mis reservas"><Icono nombre="arrow" size={22} style={{ transform: 'rotate(180deg)' }}/></Link><h1>Pagar reserva</h1></header>
      <div className={styles.formulario}>

        <section aria-labelledby="paso-datos" className={styles.paso}>
          <h2 id="paso-datos"><span>1.</span> Datos de quien paga</h2>
          <div className={styles.campos}>
            <label className={styles.campo}><span>Nombres</span>
              <input className={styles.entrada} form="form-pago" name="nombres" autoComplete="given-name" required={enLineaElegido} minLength={2} maxLength={60}
                pattern="[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .\-]{2,60}" title="Solo letras, como figuran en tu documento"
                value={pagador?.nombres ?? ''} onChange={e => cambiar({ nombres: e.target.value })} onInvalid={avisarDatos}/></label>
            <label className={styles.campo}><span>Apellidos</span>
              <input className={styles.entrada} form="form-pago" name="apellidos" autoComplete="family-name" required={enLineaElegido} minLength={2} maxLength={60}
                pattern="[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .\-]{2,60}" title="Solo letras, como figuran en tu documento"
                value={pagador?.apellidos ?? ''} onChange={e => cambiar({ apellidos: e.target.value })} onInvalid={avisarDatos}/></label>
            <div className={styles.campo}><span id="doc-etiqueta">Documento de identidad</span>
              <div className={styles.documento}>
                <select className={styles.entrada} form="form-pago" aria-label="Tipo de documento" value={pagador?.documentoTipo ?? 'DNI'}
                  onChange={e => cambiar({ documentoTipo: e.target.value as Pagador['documentoTipo'], documentoNumero: '' })}>
                  <option value="DNI">DNI</option><option value="CE">C. extranjería</option>
                </select>
                <input className={styles.entrada} form="form-pago" name="documento" aria-labelledby="doc-etiqueta" required={enLineaElegido}
                  inputMode={dni ? 'numeric' : 'text'} maxLength={dni ? 8 : 12} pattern={dni ? '[0-9]{8}' : '[A-Za-z0-9]{9,12}'}
                  title={dni ? 'El DNI tiene 8 dígitos' : 'El carné tiene de 9 a 12 caracteres'} placeholder={dni ? '8 dígitos' : '9 a 12 caracteres'}
                  value={pagador?.documentoNumero ?? ''} onChange={e => cambiar({ documentoNumero: dni ? e.target.value.replace(/\D/g, '') : e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} onInvalid={avisarDatos}/>
              </div>
            </div>
            <label className={styles.campo}><span>Celular</span>
              <span className={styles.prefijo}><b aria-hidden="true">+51</b>
                <input className={styles.entrada} form="form-pago" name="celular" type="tel" autoComplete="tel-national" inputMode="numeric" required={enLineaElegido}
                  maxLength={9} pattern="9[0-9]{8}" title="9 dígitos que empiezan con 9" placeholder="9XXXXXXXX"
                  value={pagador?.celular ?? ''} onChange={e => cambiar({ celular: e.target.value.replace(/\D/g, '') })} onInvalid={avisarDatos}/></span></label>
            <div className={styles.campo + ' ' + styles.ancho}><span>Correo electrónico</span><span className={styles.valor}>{usuario.email}<Icono nombre="check" size={16}/></span></div>
          </div>
          <p className={styles.nota}>Usamos estos datos para tu constancia de pago y para que Culqi valide la operación. Culqi enviará el comprobante a tu correo. <Link href="/cuenta">Cambiar mi correo</Link></p>
        </section>

        <section aria-labelledby="paso-reserva" className={styles.paso}>
          <h2 id="paso-reserva"><span>2.</span> Tu reserva</h2>
          <div className={styles.pills} aria-hidden="true"><span className={servicio ? '' : styles.pillActiva}><Icono nombre="drill" size={18}/>Alquiler</span><span className={servicio ? styles.pillActiva : ''}><Icono nombre="hammer" size={18}/>Servicio</span></div>
          <div className={styles.campos}>
            <div className={styles.campo}><span>{servicio ? 'Inicio del trabajo' : 'Desde'}</span><span className={styles.valor}>{fechaReserva(s.inicio)}<Icono nombre="calendar" size={16}/></span></div>
            <div className={styles.campo}><span>{servicio ? 'Fin estimado' : 'Hasta'}</span><span className={styles.valor}>{fechaReserva(s.fin)}<Icono nombre="calendar" size={16}/></span></div>
            <div className={styles.campo}><span>{servicio ? 'Proveedor' : 'Herramienta'}</span><span className={styles.valor}>{servicio ? s.snapshot.proveedor : s.snapshot.recurso}</span></div>
            <div className={styles.campo}><span>Tolerancia</span><span className={styles.valor}>{s.condiciones ? `${s.condiciones.toleranciaMinutos} min para devolver` : 'Según la cotización'}</span></div>
          </div>
          {servicio && acordada && <p className={styles.nota}><strong>Alcance:</strong> {acordada.alcance}</p>}
        </section>

        <section aria-labelledby="paso-pago" className={styles.paso}>
          <h2 id="paso-pago"><span>3.</span> Método de pago</h2>
          <div className={styles.metodos} role="radiogroup" aria-labelledby="paso-pago">
            {metodos.map(m => {
              const deshabilitado = m.id !== 'efectivo' && !enLinea;
              return <label key={m.id} className={styles.metodo + (metodo === m.id ? ' ' + styles.metodoActivo : '')}>
                <input type="radio" name="metodo" value={m.id} checked={metodo === m.id} disabled={deshabilitado} onChange={() => setMetodo(m.id)}/>
                <Logo metodo={m.id}/><strong>{m.nombre}</strong><small>{m.detalle}</small>
              </label>;
            })}
          </div>
          <div className={styles.instrucciones} key={metodo} aria-live="polite">
            {metodo === 'tarjeta' && <p><Icono nombre="shield" size={18}/>Ingresarás tu tarjeta en la ventana segura de Culqi. Qatu nunca ve ni guarda sus datos.</p>}
            {metodo === 'yape' && <p><Icono nombre="shield" size={18}/>Se abrirá Culqi: escribe tu número de celular y el código de aprobación que ves en tu app de Yape.</p>}
            {metodo === 'efectivo' && <p><Icono nombre="info" size={18}/>{servicio ? 'Paga al proveedor al terminar el trabajo; él registrará el pago en Qatu.' : 'Paga al proveedor cuando te entregue la herramienta; él registrará el pago en Qatu.'}{s.venceEn && !servicio ? ` Tu reserva se mantiene hasta el ${fechaReserva(s.venceEn)}.` : ''}</p>}
            {metodo !== 'efectivo' && <p className={styles.prueba}><strong>Modo de prueba:</strong> no se realizan cobros reales. Usa solo datos de prueba.</p>}
          </div>
        </section>
      </div>

      <aside className={styles.resumen} aria-labelledby="resumen-titulo">
        <div className={styles.tarjetaResumen}>
        <div className={styles.resumenCabecera}>
          <h2 id="resumen-titulo">Tu reserva</h2>
          <button type="button" className={styles.desplegar} aria-expanded={resumenAbierto} aria-controls="resumen-detalle" onClick={() => setResumenAbierto(a => !a)}>{resumenAbierto ? 'Ocultar detalle' : 'Ver detalle'}<Icono nombre="down" size={16}/></button>
        </div>
        <div id="resumen-detalle" className={styles.detalle + (resumenAbierto ? ' ' + styles.detalleAbierto : '')}>{resumen}</div>
        <EstadoPago solicitud={s}/>
        </div>
        {importe === null
          ? <div className={styles.sinPago}><p>Esta reserva no tiene pagos pendientes.</p><Link className="button outline" href="/reservas">Volver a mis reservas</Link></div>
          : <form id="form-pago" onSubmit={enviar} className={styles.pagar}>
            <div className={styles.total}><span>Total</span><strong>{dinero(importe)}</strong></div>
            <button type="submit" className={'button primary ' + styles.boton} disabled={procesando}>{procesando ? 'Procesando…' : metodo === 'efectivo' ? 'Pagaré en efectivo' : `Pagar ${dinero(importe)} en línea`}{!procesando && <Icono nombre="arrow" size={18}/>}</button>
            <label className={styles.acepto}><input type="checkbox" required onChange={() => setAviso('')} onInvalid={() => setAviso(a => a || 'Marca la casilla para confirmar el pago.')}/>{metodo === 'efectivo' ? `Acepto pagar ${dinero(importe)} en efectivo según las condiciones de esta reserva.` : `Acepto pagar ${dinero(importe)} por esta reserva según las condiciones mostradas.`}</label>
            {(aviso || error) && <p role="alert" className={styles.error}>{aviso || error}</p>}
            <p className={styles.seguro}><Icono nombre="shield" size={15}/>Pago procesado por Culqi</p>
          </form>}
      </aside>
    </div>
  </div>;
}
