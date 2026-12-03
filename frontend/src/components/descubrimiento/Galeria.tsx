'use client';
import {useState} from 'react';import Image from 'next/image';import Icono from './Icono';import type {FotoOferta,TipoOferta} from '@/lib/catalogo';

/** Fotos del proveedor (013.2), ya redimensionadas por la API. La primera es la portada. */
function GaleriaFotos({fotos,titulo,tipo}:{fotos:FotoOferta[];titulo:string;tipo:TipoOferta}){
  const [actual,setActual]=useState(0);const f=fotos[Math.min(actual,fotos.length-1)];
  return <div className={'gallery gallery--'+tipo+' gallery--fotos'}>
    <div className="gallery-main"><Image src={f.grande} alt={`${titulo}: foto ${actual+1} de ${fotos.length}`} width={f.ancho} height={f.alto} priority unoptimized/>{fotos.length>1&&<span className="gallery-label">{actual+1} / {fotos.length}</span>}</div>
    {fotos.length>1&&<div className="gallery-thumbs" aria-label="Fotos de la oferta">{fotos.map((v,i)=><button key={v.id} type="button" className={actual===i?'active':''} onClick={()=>setActual(i)} aria-label={`Ver foto ${i+1}`} aria-pressed={actual===i}><Image src={v.miniatura} alt="" width={140} height={95} unoptimized/></button>)}</div>}
  </div>;
}

export default function Galeria({imagen,fotos=[],titulo,tipo}:{imagen:string|null;fotos?:FotoOferta[];titulo:string;tipo:TipoOferta}){const [vista,setVista]=useState(0);if(fotos.length)return <GaleriaFotos fotos={fotos} titulo={titulo} tipo={tipo}/>;return <div className={'gallery gallery--'+tipo}><div className={'gallery-main gallery-view-'+vista}>{imagen?<Image src={imagen} alt={'Ilustración de demostración: '+titulo} width={900} height={650} priority/>:<span className="no-photo"><Icono nombre="tool" size={80}/>Imagen no disponible</span>}<span className="gallery-label">Ilustración de demostración</span></div>{imagen&&<div className="gallery-thumbs" aria-label="Vistas de la ilustración">{['Vista general','Acercamiento'].map((v,i)=><button key={v} className={vista===i?'active':''} onClick={()=>setVista(i)} aria-label={v} aria-pressed={vista===i}><Image src={imagen} alt="" width={140} height={95}/></button>)}<span>Imágenes ilustrativas.<br/>Consulta las características de la oferta.</span></div>}</div>;}
