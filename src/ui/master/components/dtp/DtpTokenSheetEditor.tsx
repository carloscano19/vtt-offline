import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { Entity } from '../../../../types/entity';
import {
  ARMOR_NAMES,
  DtpArmorKey,
  DtpAttackTableKey,
  TABLE_META
} from '../../../../modules/dtp/dtpTables';
import { useGameStore } from '../../../../stores/useGameStore';

interface DtpTokenSheetEditorProps {
  entity: Entity;
  onClose: () => void;
}

const ARMOR_KEYS: DtpArmorKey[] = ['sa', 'cuero', 'cueroEnd', 'cmalla', 'coraza', 'pdur'];
const ATTACK_KEYS: DtpAttackTableKey[] = ['wat1', 'wat2', 'wat3', 'wat4', 'wat5', 'wat6', 'wat7', 'wat8', 'wsd'];

export const DtpTokenSheetEditor: React.FC<DtpTokenSheetEditorProps> = ({ entity, onClose }) => {
  const patchTokenDtp = useGameStore((s) => s.patchTokenDtp);
  const existing = entity.dtp;
  const isPj = entity.side === 'jugador';

  // No inventar valores cuando el token aún no tiene ficha
  const [pvCurrent, setPvCurrent] = useState(existing ? String(existing.pvCurrent) : '');
  const [pvMax, setPvMax] = useState(existing ? String(existing.pvMax) : '');
  const [ppCurrent, setPpCurrent] = useState(
    existing && existing.ppCurrent !== undefined ? String(existing.ppCurrent) : ''
  );
  const [ppMax, setPpMax] = useState(
    existing && existing.ppMax !== undefined ? String(existing.ppMax) : ''
  );
  const [BO, setBO] = useState(existing ? String(existing.BO) : '');
  const [BD, setBD] = useState(existing ? String(existing.BD) : '');
  const [BL, setBL] = useState(existing ? String(existing.BL) : '');
  const [BM, setBM] = useState(existing ? String(existing.BM) : '');
  const [BDM, setBDM] = useState(existing ? String(existing.BDM) : '');
  const [MM, setMM] = useState(existing ? String(existing.MM) : '');
  const [INI, setINI] = useState(existing ? String(existing.INI) : '');
  const [armor, setArmor] = useState<DtpArmorKey>(existing?.armor || 'cuero');
  const [defaultAttackType, setDefaultAttackType] = useState<DtpAttackTableKey>(
    existing?.defaultAttackType || 'wat1'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parseOptInt = (val: string): number | null => {
    if (val.trim() === '') return null;
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : null;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();

    const parsedPvMax = parseOptInt(pvMax);
    const parsedPvCur = parseOptInt(pvCurrent);

    // Exigir al menos los PV máximos reales (sin inventar 100)
    const effectivePvMax = parsedPvMax ?? (parsedPvCur !== null && parsedPvCur >= 1 ? parsedPvCur : null);
    if (effectivePvMax === null || effectivePvMax < 1) {
      setErrorMsg('Introduce al menos la Vida máxima (PV ≥ 1).');
      return;
    }

    const nextPvMax = Math.max(1, effectivePvMax);
    const nextPvCur = parsedPvCur !== null ? Math.max(0, parsedPvCur) : nextPvMax;

    const parsedPpMax = parseOptInt(ppMax);
    const parsedPpCur = parseOptInt(ppCurrent);
    const hasPp = parsedPpMax !== null || parsedPpCur !== null;
    const nextPpMax = Math.max(0, parsedPpMax ?? parsedPpCur ?? 0);
    const nextPpCur = parsedPpCur !== null ? Math.max(0, parsedPpCur) : nextPpMax;

    setErrorMsg(null);
    patchTokenDtp(entity.id, {
      pvCurrent: nextPvCur,
      pvMax: nextPvMax,
      ...(hasPp || (isPj && existing?.ppMax !== undefined)
        ? { ppCurrent: nextPpCur, ppMax: nextPpMax }
        : {}),
      BO: parseOptInt(BO) ?? 0,
      BD: parseOptInt(BD) ?? 0,
      BL: parseOptInt(BL) ?? 0,
      BM: parseOptInt(BM) ?? 0,
      BDM: parseOptInt(BDM) ?? 0,
      MM: parseOptInt(MM) ?? 0,
      INI: parseOptInt(INI) ?? 0,
      armor,
      defaultAttackType
    });
    onClose();
  };

  return (
    <form
      onSubmit={handleSave}
      className="mt-2 p-2.5 rounded-lg bg-slate-950/90 border border-sky-500/40 space-y-2 text-[11px]"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between text-sky-300 font-semibold pb-1 border-b border-slate-800">
        <span>{existing ? 'Editar ficha' : 'Rellenar ficha'} · {entity.name}</span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
          title="Cancelar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Vida (PV) y Poder (PP) */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-rose-300 font-semibold mb-0.5">
            Vida (PV) actual / máx
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              placeholder="Actual"
              value={pvCurrent}
              onChange={(e) => {
                setPvCurrent(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={1}
              placeholder="Máx"
              value={pvMax}
              onChange={(e) => {
                setPvMax(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
          </div>
        </div>
        <div>
          <label className="block text-[10px] text-sky-300 font-semibold mb-0.5">
            Poder (PP) actual / máx
          </label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              placeholder="Actual"
              value={ppCurrent}
              onChange={(e) => setPpCurrent(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={0}
              placeholder="Máx"
              value={ppMax}
              onChange={(e) => setPpMax(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
          </div>
        </div>
      </div>

      {/* Stats numéricos */}
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { label: 'BO', val: BO, set: setBO, color: 'text-emerald-300' },
          { label: 'BD', val: BD, set: setBD, color: 'text-rose-300' },
          { label: 'BL', val: BL, set: setBL, color: 'text-emerald-300' },
          { label: 'BM', val: BM, set: setBM, color: 'text-purple-300' },
          { label: 'BDM', val: BDM, set: setBDM, color: 'text-rose-300' },
          { label: 'MM', val: MM, set: setMM, color: 'text-amber-300' },
          { label: 'INI', val: INI, set: setINI, color: 'text-sky-300' }
        ].map((f) => (
          <div key={f.label}>
            <label className={`block text-[10px] font-semibold mb-0.5 ${f.color}`}>{f.label}</label>
            <input
              type="number"
              placeholder="0"
              value={f.val}
              onChange={(e) => f.set(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500 placeholder:text-slate-600"
            />
          </div>
        ))}
      </div>

      {/* Armadura y Ataque habitual */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">Armadura</label>
          <select
            value={armor}
            onChange={(e) => setArmor(e.target.value as DtpArmorKey)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-sky-500"
          >
            {ARMOR_KEYS.map((k) => (
              <option key={k} value={k}>
                {ARMOR_NAMES[k]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">Ataque habitual</label>
          <select
            value={defaultAttackType}
            onChange={(e) => setDefaultAttackType(e.target.value as DtpAttackTableKey)}
            className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white text-[11px] focus:outline-none focus:border-sky-500"
          >
            {ATTACK_KEYS.map((k) => (
              <option key={k} value={k}>
                {TABLE_META[k].shortName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {errorMsg && (
        <div className="text-[10px] text-amber-300 bg-amber-950/50 border border-amber-600/40 rounded px-2 py-1">
          {errorMsg}
        </div>
      )}

      <div className="flex justify-end gap-1.5 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
        >
          <Check className="w-3 h-3" />
          <span>Guardar</span>
        </button>
      </div>
    </form>
  );
};
