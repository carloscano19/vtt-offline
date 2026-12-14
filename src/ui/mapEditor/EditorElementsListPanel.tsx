import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Crosshair, Trash2 } from 'lucide-react';
import type { EditorMapRecord } from '../../types/mapEditor';
import {
  buildEditorElementsByLayer,
  EditorElementGroupKey,
  EditorElementListItem,
  UniversalElementRef
} from '../../modules/mapEditor/editorElementsEngine';

export interface EditorElementsListPanelProps {
  mapDoc: EditorMapRecord;
  selectedRef: UniversalElementRef | null;
  onHoverElement: (ref: UniversalElementRef | null) => void;
  onSelectAndCenterElement: (item: EditorElementListItem) => void;
  onDeleteElement: (ref: UniversalElementRef) => void;
  onClearGroup: (group: EditorElementGroupKey) => void;
}

export const EditorElementsListPanel: React.FC<EditorElementsListPanelProps> = ({
  mapDoc,
  selectedRef,
  onHoverElement,
  onSelectAndCenterElement,
  onDeleteElement,
  onClearGroup
}) => {
  const sections = useMemo(() => buildEditorElementsByLayer(mapDoc), [mapDoc]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [confirmClearGroup, setConfirmClearGroup] = useState<EditorElementGroupKey | null>(null);

  const totalCount = useMemo(
    () => sections.reduce((acc, s) => acc + s.items.length, 0),
    [sections]
  );

  if (totalCount === 0) {
    return (
      <div className="py-4 px-2 text-center text-[11px] text-slate-400">
        Todavía no hay elementos colocados en el mapa.
      </div>
    );
  }

  return (
    <div
      className="space-y-1.5 max-h-80 overflow-y-auto overflow-x-hidden pr-0.5"
      onMouseLeave={() => onHoverElement(null)}
    >
      {sections.map((section) => {
        if (section.items.length === 0) return null;
        const isCollapsed = Boolean(collapsedGroups[section.key]);
        const isConfirming = confirmClearGroup === section.key;

        return (
          <div
            key={section.key}
            className="rounded-lg bg-slate-900/75 border border-slate-800 overflow-hidden"
          >
            <div className="px-2 py-1 bg-slate-950/80 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() =>
                  setCollapsedGroups((prev) => ({
                    ...prev,
                    [section.key]: !prev[section.key]
                  }))
                }
                className="flex items-center gap-1 text-[10px] font-bold text-slate-200 hover:text-white cursor-pointer min-w-0"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                <span className="truncate">{section.label}</span>
                <span className="font-mono text-sky-300">({section.items.length})</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setConfirmClearGroup((curr) => (curr === section.key ? null : section.key))
                }
                className="text-[9px] font-semibold text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded hover:bg-rose-950/70 cursor-pointer shrink-0"
                title={`Borrar todo de ${section.label}`}
              >
                Borrar todo
              </button>
            </div>

            {isConfirming && (
              <div className="px-2 py-1.5 bg-rose-950/80 border-y border-rose-500/50 flex items-center justify-between gap-1.5 text-[10px]">
                <span className="text-rose-100 font-medium truncate">
                  ¿Borrar {section.items.length} de {section.label}?
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onClearGroup(section.key);
                      setConfirmClearGroup(null);
                    }}
                    className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                  >
                    Sí
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearGroup(null)}
                    className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    No
                  </button>
                </div>
              </div>
            )}

            {!isCollapsed && (
              <div className="divide-y divide-slate-800/70">
                {section.items.map((item) => {
                  const isSelected =
                    selectedRef?.kind === item.ref.kind && selectedRef?.id === item.ref.id;
                  return (
                    <div
                      key={`${item.ref.kind}:${item.ref.id}`}
                      onMouseEnter={() => onHoverElement(item.ref)}
                      onMouseLeave={() => onHoverElement(null)}
                      onClick={() => onSelectAndCenterElement(item)}
                      className={`px-2 py-1 flex items-center justify-between gap-1.5 text-[10px] cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-sky-600/30 text-white'
                          : 'hover:bg-slate-800/80 text-slate-200'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold truncate flex items-center gap-1">
                          <Crosshair className="w-2.5 h-2.5 text-sky-400 shrink-0 opacity-75" />
                          <span className="truncate">{item.label}</span>
                        </div>
                        <div className="text-[9px] text-slate-400 truncate pl-3.5">
                          {item.subtitle}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onHoverElement(null);
                          onDeleteElement(item.ref);
                        }}
                        aria-label={`Borrar ${item.label}`}
                        title="Borrar elemento"
                        className="p-1 rounded hover:bg-rose-900/75 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
