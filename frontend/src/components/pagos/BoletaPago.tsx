'use client';

import Link from 'next/link';
import Icono from '@/components/descubrimiento/Icono';
import { dinero, fechaReserva, type SolicitudReserva } from '@/lib/api/reservas';
import styles from './boleta.module.css';

/** Constancia simple de un pago en línea aprobado. No es un comprobante tributario. */
export default function BoletaPago({ reserva: s, cliente }: { reserva: SolicitudReserva; cliente: string }) {
  const p = s.ultimoPago;
  if (!p || p.estado !== 'APROBADO' || p.reembolsoPendiente) return null;
  const servicio = s.snapshot.tipo === 'servicio';
  const operacion = p.operacion.replace(/-/g, '').slice(0, 10).toUpperCase();

  return <div className={styles.contenedor}>
    <article className={styles.boleta} aria-labelledby="boleta-titulo">
      <header className={styles.cabecera}>
        <span className={styles.ok}><Icono nombre="check" size={26}/></span>
        <h1 id="boleta-titulo">¡Pago realizado!</h1>
        <p>Constancia de pago · Qatu</p>
      </header>
      <p className={styles.monto}>{dinero(p.importeCentimos)}</p>
      <dl className={styles.datos}>
        <div><dt>N.° de operación</dt><dd>{operacion}</dd></div>
        <div><dt>Fecha</dt><dd>{p.resueltoEn ? fechaReserva(p.resueltoEn) : '—'}</dd></div>
        <div><dt>Concepto</dt><dd>{servicio ? 'Servicio' : 'Alquiler'}: {s.snapshot.titulo}</dd></div>
        <div><dt>Proveedor</dt><dd>{s.snapshot.proveedor}</dd></div>
        <div><dt>Pagado por</dt><dd>{p.pagador?.nombre ?? cliente}</dd></div>
        {p.pagador && <div><dt>Documento</dt><dd>{p.pagador.documento}</dd></div>}
        <div><dt>{servicio ? 'Inicio' : 'Desde'}</dt><dd>{fechaReserva(s.inicio)}</dd></div>
        <div><dt>{servicio ? 'Fin estimado' : 'Hasta'}</dt><dd>{fechaReserva(s.fin)}</dd></div>
        <div><dt>Medio de pago</dt><dd>En línea (Culqi)</dd></div>
        <div className={styles.totalFila}><dt>Total pagado</dt><dd>{dinero(p.importeCentimos)}</dd></div>
      </dl>
      <p className={styles.aviso}>Modo de prueba: no se realizó un cobro real. Esta constancia no es un comprobante tributario.</p>
    </article>
    <div className={styles.acciones}>
      <button type="button" className="button outline" onClick={() => window.print()}>Imprimir o guardar PDF</button>
      <Link className="button primary" href="/reservas">Ir a mis reservas</Link>
    </div>
  </div>;
}
