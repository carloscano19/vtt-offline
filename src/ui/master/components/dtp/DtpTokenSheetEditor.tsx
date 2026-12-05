import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { Entity, TokenDtpStats } from '../../../../types/entity';
import {
  ARMOR_NAMES,
  DtpArmorKey,
  DtpAttackTableKey,
  TABLE_META
} from '../../../../modules/dtp/dtpTables';
import { createDefaultTokenDtp } from '../../../../modules/dtp/tokenDtpHelpers';
import { useGameStore } from '../../../../stores/useGameStore';

interface DtpTokenSheetEditorProps {
  entity: Entity;
  onClose: () => void;
}

const ARMOR_KEYS: DtpArmorKey[] = ['sa', 'cuero', 'cueroEnd', 'cmalla', 'coraza', 'pdur'];
const ATTACK_KEYS: DtpAttackTableKey[] = ['wat1', 'wat2', 'wat3', 'wat4', 'wat5', 'wat6', 'wat7', 'wat8', 'wsd'];

export const DtpTokenSheetEditor: React.FC<DtpTokenSheetEditorProps> = ({ entity, onClose }) => {
  const patchTokenDtp = useGameStore((s) => s.patchTokenDtp);
  const initial: TokenDtpStats = entity.dtp || createDefaultTokenDtp(entity.side || 'enemigo');
  const isPj = entity.side === 'jugador';

  const [pvCurrent, setPvCurrent] = useState(String(initial.pvCurrent));
  const [pvMax, setPvMax] = useState(String(initial.pvMax));
  const [ppCurrent, setPpCurrent] = useState(String(initial.ppCurrent ?? (isPj ? 20 : 0)));
  const [ppMax, setPpMax] = useState(String(initial.ppMax ?? (isPj ? 20 : 0)));
  const [BO, setBO] = useState(String(initial.BO));
  const [BD, setBD] = useState(String(initial.BD));
  const [BL, setBL] = useState(String(initial.BL));
  const [BM, setBM] = useState(String(initial.BM));
  const [BDM, setBDM] = useState(String(initial.BDM));
  const [MM, setMM] = useState(String(initial.MM));
  const [INI, setINI] = useState(String(initial.INI));
  const [armor, setArmor] = useState<DtpArmorKey>(initial.armor || 'cuero');
  const [defaultAttackType, setDefaultAttackType] = useState<DtpAttackTableKey>(
    initial.defaultAttackType || 'wat1'
  );

  const parseIntOr = (val: string, fallback: number) => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : fallback;
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const nextPvMax = Math.max(1, parseIntOr(pvMax, initial.pvMax));
    const nextPvCur = Math.max(0, parseIntOr(pvCurrent, nextPvMax));
    const nextPpMax = Math.max(0, parseIntOr(ppMax, 0));
    const nextPpCur = Math.max(0, parseIntOr(ppCurrent, nextPpMax));

    patchTokenDtp(entity.id, {
      pvCurrent: nextPvCur,
      pvMax: nextPvMax,
      ...(isPj || nextPpMax > 0 || nextPpCur > 0
        ? { ppCurrent: nextPpCur, ppMax: nextPpMax }
        : {}),
      BO: parseIntOr(BO, 0),
      BD: parseIntOr(BD, 0),
      BL: parseIntOr(BL, 0),
      BM: parseIntOr(BM, 0),
      BDM: parseIntOr(BDM, 0),
      MM: parseIntOr(MM, 0),
      INI: parseIntOr(INI, 0),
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
        <span>Ficha DTP · {entity.name}</span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white p-0.5 rounded"
          title="Cancelar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* PV y PP */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">PV (actual / máx)</label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              value={pvCurrent}
              onChange={(e) => setPvCurrent(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={1}
              value={pvMax}
              onChange={(e) => setPvMax(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>
        <div>
          <label className="block text-[10px] text-slate-400 mb-0.5">PP (actual / máx)</label>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0}
              value={ppCurrent}
              onChange={(e) => setPpCurrent(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500"
            />
            <span className="text-slate-500">/</span>
            <input
              type="number"
              min={0}
              value={ppMax}
              onChange={(e) => setPpMax(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500"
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
              value={f.val}
              onChange={(e) => f.set(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-white font-mono text-center focus:outline-none focus:border-sky-500"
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

      <div className="flex justify-end gap-1.5 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold text-[11px] flex items-center gap-1"
        >
          <Check className="w-3 h-3" />
          <span>Guardar</span>
        </button>
      </div>
    </form>
  );
};
