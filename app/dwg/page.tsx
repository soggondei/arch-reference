'use client';

import { useState } from 'react';
import Link from 'next/link';
import { blankDocument } from '@/lib/drawing-review';
import CadImport from '@/components/CadImport';
import s from '@/components/DrawingReview.module.css';

export default function DwgPage(){
  const [drawing,change]=useState(blankDocument);
  const [busy,loading]=useState(false);
  return <main className={s.panel} style={{maxWidth:1080,margin:'1.5rem auto',width:'100%',color:'#1a3531'}}>
    <header className={s.header}>
      <div><h1 style={{fontWeight:750,fontSize:'1.35rem'}}>LV LAB · DWG 면적 검토</h1>
        <p>프로젝트 미지정 · 이 화면의 결과는 브라우저에서만 검토합니다. 필요한 내역은 검토표로 내려받으세요.</p>
      </div>
      <Link href="/">업무관리 홈 →</Link>
    </header>
    <CadImport drawing={drawing} change={change} locked={busy} loading={loading}/>
  </main>;
}
