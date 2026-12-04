import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownAZ,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpZA,
  Check,
  Copy,
  Delete,
  Eraser,
  FileText,
  HelpCircle,
  ListChecks,
  Plus,
  Save,
  Share2,
  Shield,
  Table2,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { PlayerLine, WarPlanPlayer, WarPlanSize, WarPlanSnapshot } from '../types/warPlan';
import {
  buildShareReportEntries,
  buildWhatsAppReportText,
  getBaseCountForSize,
  getMissingWarBases,
  normalizePlayerSortKey,
  WAR_PLAN_SIZES,
} from '../utils/warPlanFormatting';
import { WarPlanShareModal } from './WarPlanShareModal';

interface WarRoomPageProps {
  plan: WarPlanSnapshot;
  isLoading: boolean;
  isEditorUnlocked: boolean;
  hasUnsavedChanges: boolean;
  onUpdatePlan: (updater: (prev: WarPlanSnapshot) => WarPlanSnapshot) => void;
  onSavePlanToGitHub: (planOverride?: WarPlanSnapshot) => Promise<void>;
  onNavigateBack: () => void;
}

const SELECTION_STORAGE_KEY = 'colombia-force-war-selection-v1';

const QUICK_STATES: Array<{ value: 'esperar' | 'libre' | 'espiar'; label: string }> = [
  { value: 'esperar', label: 'Esperar' },
  { value: 'libre', label: 'Libre' },
  { value: 'espiar', label: 'Espiar' },
];

interface StoredSelectionState {
  selectedIds: string[];
  showOnlySelected: boolean;
}

function loadInitialSelectionState(plan: WarPlanSnapshot): StoredSelectionState {
  const validIds = new Set(plan.players.map((p) => p.id));

  if (Array.isArray(plan.selectedIds)) {
    const planSelected = plan.selectedIds.filter(
      (id): id is string => typeof id === 'string' && validIds.has(id),
    );
    const planShowOnly = Boolean(plan.showOnlySelected && planSelected.length >= 5);
    return { selectedIds: planSelected, showOnlySelected: planShowOnly };
  }

  try {
    const raw = window.localStorage.getItem(SELECTION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSelectionState>;
      const selectedIds = Array.isArray(parsed.selectedIds)
        ? parsed.selectedIds.filter(
            (id): id is string => typeof id === 'string' && validIds.has(id),
          )
        : [];
      const showOnlySelected = Boolean(parsed.showOnlySelected && selectedIds.length >= 5);
      if (selectedIds.length > 0 || showOnlySelected) {
        return { selectedIds, showOnlySelected };
      }
    }
  } catch {
    // Ignorar errores de almacenamiento
  }

  return { selectedIds: [], showOnlySelected: false };
}

function isWaitValue(objective: string): boolean {
  return objective.trim().toLowerCase().includes('esperar');
}

function formatObjectiveInput(prevValue: string, nextValue: string): string {
  if (nextValue.length > prevValue.length && nextValue.endsWith(' ')) {
    const base = nextValue.slice(0, -1);
    if (!base.trim()) return '';
    if (base.endsWith(', ')) return base;
    if (base.endsWith(',')) return `${base} `;
    return `${base}, `;
  }
  return nextValue;
}

function hasQuickState(objective: string, state: 'esperar' | 'libre' | 'espiar'): boolean {
  return new RegExp(`(?:^|\\s|,)${state}(?=\\s|,|$)`, 'i').test(objective);
}

export function WarRoomPage({
  plan,
  isLoading,
  isEditorUnlocked,
  hasUnsavedChanges,
  onUpdatePlan,
  onSavePlanToGitHub,
  onNavigateBack,
}: WarRoomPageProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(
    () => loadInitialSelectionState(plan).selectedIds,
  );
  const [showOnlySelected, setShowOnlySelected] = useState<boolean>(
    () => loadInitialSelectionState(plan).showOnlySelected,
  );
  const [isSelectingRoster, setIsSelectingRoster] = useState<boolean>(false);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc' | null>(null);
  const [lineSortOrder, setLineSortOrder] = useState<'Def' | 'Atk' | null>(null);

  const [activeKeypadPlayerId, setActiveKeypadPlayerId] = useState<string | null>(null);
  const [isDefenseKeypadOpen, setIsDefenseKeypadOpen] = useState<boolean>(false);
  const [defenseDraft, setDefenseDraft] = useState<string>('');

  const [previewTab, setPreviewTab] = useState<'report' | 'whatsapp'>('report');
  const [copiedPreview, setCopiedPreview] = useState<boolean>(false);

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [isShareOpen, setIsShareOpen] = useState<boolean>(false);
  const [showEditListModal, setShowEditListModal] = useState<boolean>(false);
  const [showClearConfirmModal, setShowClearConfirmModal] = useState<boolean>(false);
  const [showSmallRosterWarning, setShowSmallRosterWarning] = useState<boolean>(false);
  const [showRosterLimitWarning, setShowRosterLimitWarning] = useState<boolean>(false);
  const [saveValidationWarning, setSaveValidationWarning] = useState<{
    missingPlayers: WarPlanPlayer[];
    missingBases: number[];
  } | null>(null);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [pendingWarSizeChange, setPendingWarSizeChange] = useState<WarPlanSize | null>(null);
  const [pendingLineChange, setPendingLineChange] = useState<{
    player: WarPlanPlayer;
    nextLine: PlayerLine;
  } | null>(null);
  const [pendingDeletePlayer, setPendingDeletePlayer] = useState<WarPlanPlayer | null>(null);
  const [permanentSort, setPermanentSort] = useState<
    'default' | 'name-asc' | 'name-desc' | 'line-def' | 'line-atk'
  >('default');

  const [newPlayerName, setNewPlayerName] = useState<string>('');
  const [newPlayerLine, setNewPlayerLine] = useState<PlayerLine | null>(null);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterNote, setRosterNote] = useState<string | null>(null);
  const [bannerLoadError, setBannerLoadError] = useState<boolean>(false);

  const isCoarsePointer = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const mobileTouch =
      navigator.maxTouchPoints > 0 && window.innerWidth < 1024;
    return coarse || mobileTouch;
  }, []);

  // Sincronizar selección cuando llega un snapshot nuevo desde GitHub sin cambios locales pendientes
  useEffect(() => {
    if (hasUnsavedChanges) return;
    const validIds = new Set(plan.players.map((p) => p.id));
    if (Array.isArray(plan.selectedIds)) {
      const nextSelected = plan.selectedIds.filter(
        (id): id is string => typeof id === 'string' && validIds.has(id),
      );
      setSelectedIds(nextSelected);
      setShowOnlySelected(Boolean(plan.showOnlySelected && nextSelected.length >= 5));
    } else {
      setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
    }
  }, [plan.players, plan.selectedIds, plan.showOnlySelected, hasUnsavedChanges]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SELECTION_STORAGE_KEY,
        JSON.stringify({ selectedIds, showOnlySelected }),
      );
    } catch {
      // Ignorar errores de almacenamiento
    }
  }, [selectedIds, showOnlySelected]);

  useEffect(() => {
    if (!copiedPreview) return;
    const timer = window.setTimeout(() => setCopiedPreview(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copiedPreview]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedCount = selectedIds.length;

  const displayedPlayers = useMemo(() => {
    if (isSelectingRoster) return plan.players;
    if (showOnlySelected) {
      return plan.players.filter((p) => selectedSet.has(p.id));
    }
    return plan.players;
  }, [plan.players, isSelectingRoster, showOnlySelected, selectedSet]);

  const visitorPlayers = useMemo(() => {
    const base =
      plan.showOnlySelected && Array.isArray(plan.selectedIds) && plan.selectedIds.length >= 5
        ? plan.players.filter((p) => new Set(plan.selectedIds).has(p.id))
        : plan.players;
    return base.filter((p) => p.objective.trim() !== '');
  }, [plan.players, plan.selectedIds, plan.showOnlySelected]);

  const activeDefensePlayers = useMemo(() => {
    const pool = showOnlySelected && !isSelectingRoster ? displayedPlayers : plan.players;
    return pool.filter((p) => p.line === 'Def');
  }, [displayedPlayers, plan.players, showOnlySelected, isSelectingRoster]);

  const currentSharedDefenseObjective = useMemo(() => {
    const nonEmpty = Array.from(
      new Set(
        activeDefensePlayers
          .map((p) => p.objective.trim())
          .filter((val) => val.length > 0),
      ),
    );
    return nonEmpty.length === 1 ? nonEmpty[0] : nonEmpty[0] ?? '';
  }, [activeDefensePlayers]);

  useEffect(() => {
    if (isDefenseKeypadOpen) {
      setDefenseDraft(currentSharedDefenseObjective);
    }
  }, [isDefenseKeypadOpen, currentSharedDefenseObjective]);

  const assignedCount = useMemo(
    () => displayedPlayers.filter((p) => p.objective.trim() !== '').length,
    [displayedPlayers],
  );

  const missingAssignmentPlayers = useMemo(
    () =>
      displayedPlayers.filter(
        (p) => !p.objective.replace(/,\s*$/, '').trim(),
      ),
    [displayedPlayers],
  );

  const sortedPermanentPlayers = useMemo(() => {
    if (permanentSort === 'default') return plan.players;
    const list = [...plan.players];
    list.sort((a, b) => {
      const nameCmp = normalizePlayerSortKey(a.name).localeCompare(
        normalizePlayerSortKey(b.name),
        'es',
        { sensitivity: 'base' },
      );
      if (permanentSort === 'name-asc') return nameCmp;
      if (permanentSort === 'name-desc') return -nameCmp;
      if (a.line !== b.line) {
        if (permanentSort === 'line-def') return a.line === 'Def' ? -1 : 1;
        return a.line === 'Atk' ? -1 : 1;
      }
      return nameCmp;
    });
    return list;
  }, [plan.players, permanentSort]);

  const stats = useMemo(() => {
    const total = displayedPlayers.length;
    let assigned = 0;
    let waiting = 0;
    for (const p of displayedPlayers) {
      const obj = p.objective.trim();
      if (!obj || isWaitValue(obj)) {
        waiting += 1;
      } else {
        assigned += 1;
      }
    }
    return { total, assigned, waiting };
  }, [displayedPlayers]);

  const reportEntries = useMemo(
    () => buildShareReportEntries(displayedPlayers),
    [displayedPlayers],
  );

  const whatsappPreviewText = useMemo(
    () => buildWhatsAppReportText(displayedPlayers, plan.warSize),
    [displayedPlayers, plan.warSize],
  );

  const isReadyToShare = !hasUnsavedChanges && assignedCount > 0;

  // Edición de objetivos inline
  const handleObjectiveChange = (id: string, objective: string) => {
    if (!isEditorUnlocked) return;
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      players: prev.players.map((p) => (p.id === id ? { ...p, objective } : p)),
    }));
  };

  const handleApplyDefenseObjective = (nextObjective: string) => {
    if (!isEditorUnlocked) return;
    setSyncNotice(null);
    setDefenseDraft(nextObjective);
    const targetIds = new Set(activeDefensePlayers.map((p) => p.id));
    onUpdatePlan((prev) => ({
      ...prev,
      players: prev.players.map((p) =>
        targetIds.has(p.id) ? { ...p, objective: nextObjective } : p,
      ),
    }));
  };

  const handleObjectiveKeyDown = (
    e: KeyboardEvent<HTMLInputElement>,
    currentValue: string,
    onChangeValue: (next: string) => void,
  ) => {
    if (e.key !== ' ') return;
    e.preventDefault();
    const input = e.currentTarget;
    const start = input.selectionStart ?? currentValue.length;
    const end = input.selectionEnd ?? currentValue.length;
    const before = currentValue.slice(0, start);
    const after = currentValue.slice(end);
    if (!before.trim()) return;
    const insertion = before.endsWith(', ')
      ? ''
      : before.endsWith(',')
        ? ' '
        : ', ';
    const nextVal = `${before}${insertion}${after}`;
    onChangeValue(nextVal);
    window.requestAnimationFrame(() => {
      const pos = before.length + insertion.length;
      input.setSelectionRange(pos, pos);
    });
  };

  const handleToggleQuickState = (
    current: string,
    state: 'esperar' | 'libre' | 'espiar',
    onChangeValue: (next: string) => void,
  ) => {
    const stateRegex = new RegExp(`(?:^|\\s+|,\\s*)${state}(?=\\s|,|$)`, 'i');
    if (stateRegex.test(current)) {
      const next = current
        .replace(new RegExp(`(?:,\\s*|\\s+)${state}(?=\\s|,|$)`, 'ig'), '')
        .replace(new RegExp(`^${state}(?:,\\s*|\\s+)?`, 'ig'), '')
        .replace(/,\s*$/, '')
        .trim();
      onChangeValue(next);
      return;
    }

    if (!current.trim()) {
      onChangeValue(state);
      return;
    }
    const next = /\s$/.test(current)
      ? `${current}${state}`
      : `${current} ${state}`;
    onChangeValue(next);
  };

  const handleKeypadComma = (
    current: string,
    onChangeValue: (next: string) => void,
  ) => {
    if (!current.trim()) return;
    if (current.endsWith(', ')) return;
    if (current.endsWith(',')) {
      onChangeValue(`${current} `);
      return;
    }
    onChangeValue(`${current.trimEnd()}, `);
  };

  const handleKeypadDigit = (
    current: string,
    digit: string,
    onChangeValue: (next: string) => void,
  ) => {
    if (!current.trim()) {
      onChangeValue(digit);
      return;
    }
    if (/(?:esperar|libre|espiar)$/i.test(current)) {
      onChangeValue(`${current} ${digit}`);
      return;
    }
    onChangeValue(`${current}${digit}`);
  };

  const handleKeypadBackspace = (
    current: string,
    onChangeValue: (next: string) => void,
  ) => {
    if (!current) return;
    if (current.endsWith(', ')) {
      onChangeValue(current.slice(0, -2));
      return;
    }
    const stateSuffix = current.match(/(?:,\s*|\s+)?(esperar|libre|espiar)$/i);
    if (stateSuffix && stateSuffix.index !== undefined) {
      onChangeValue(
        current.slice(0, stateSuffix.index).replace(/,\s*$/, '').trimEnd(),
      );
      return;
    }
    onChangeValue(current.slice(0, -1));
  };

  const renderObjectiveKeypad = (
    currentValue: string,
    onChangeValue: (next: string) => void,
    onCloseKeypad: () => void,
  ) => (
    <div className="mt-2 w-full max-w-full overflow-hidden rounded-lg border-2 border-[#3b5573] bg-[#0b1422] p-2 shadow-xl">
      <div className="space-y-1.5">
        <div className="grid grid-cols-5 gap-1.5">
          {['1', '2', '3', '4', '5'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleKeypadDigit(currentValue, digit, onChangeValue)}
              className="touch-manipulation rounded-md border border-[#334b66] bg-[#101c2d] py-2 font-mono text-sm font-bold text-white transition-colors hover:border-[#c6f36b] hover:bg-[#172840] active:bg-[#c6f36b] active:text-[#111c08]"
            >
              {digit}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          {['6', '7', '8', '9', '0'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleKeypadDigit(currentValue, digit, onChangeValue)}
              className="touch-manipulation rounded-md border border-[#334b66] bg-[#101c2d] py-2 font-mono text-sm font-bold text-white transition-colors hover:border-[#c6f36b] hover:bg-[#172840] active:bg-[#c6f36b] active:text-[#111c08]"
            >
              {digit}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {QUICK_STATES.map((st) => {
            const active = hasQuickState(currentValue, st.value);
            const activeStyle =
              st.value === 'esperar'
                ? 'border-[#f7aa37]/70 bg-[#f7aa37]/20 text-[#f7aa37]'
                : st.value === 'libre'
                  ? 'border-[#c6f36b]/70 bg-[#c6f36b]/20 text-[#c6f36b]'
                  : 'border-blue-400/70 bg-blue-500/20 text-blue-300';
            return (
              <button
                key={st.value}
                type="button"
                onClick={() =>
                  handleToggleQuickState(currentValue, st.value, onChangeValue)
                }
                className={`touch-manipulation rounded-md border px-2 py-2 text-center text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? activeStyle
                    : 'border-[#2a3f59] bg-[#0a111d] text-slate-300 hover:border-[#3b5573] hover:text-white'
                }`}
              >
                {st.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => handleKeypadComma(currentValue, onChangeValue)}
            aria-label="Coma y espacio"
            title="Agregar coma y espacio"
            className="touch-manipulation rounded-md border border-[#334b66] bg-[#101c2d] py-2 font-mono text-base font-bold text-[#f7aa37] transition-colors hover:border-[#f7aa37]/70 hover:bg-[#172840]"
          >
            ,
          </button>

          <button
            type="button"
            onClick={() => handleKeypadBackspace(currentValue, onChangeValue)}
            aria-label="Borrar"
            title="Borrar"
            className="touch-manipulation inline-flex items-center justify-center rounded-md border border-rose-500/40 bg-rose-500/10 py-2 text-rose-300 transition-colors hover:bg-rose-500/20"
          >
            <Delete className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onCloseKeypad}
            className="touch-manipulation rounded-md border border-[#c6f36b] bg-[#c6f36b] py-2 text-xs font-bold text-[#111c08] transition-colors hover:bg-[#d9f99d]"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );

  // Tamaño de guerra con advertencia si ya hay asignaciones o jugadores seleccionados
  const handleSizeChange = (nextSize: WarPlanSize) => {
    if (!isEditorUnlocked || nextSize === plan.warSize) return;
    if (assignedCount > 0 || selectedCount > 0) {
      setPendingWarSizeChange(nextSize);
      return;
    }
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      warSize: nextSize,
    }));
  };

  const handleConfirmWarSizeChange = () => {
    if (!pendingWarSizeChange) return;
    const nextSize = pendingWarSizeChange;
    const isLarger =
      getBaseCountForSize(nextSize) > getBaseCountForSize(plan.warSize);
    setPendingWarSizeChange(null);
    setSyncNotice(null);
    setActiveKeypadPlayerId(null);
    setIsDefenseKeypadOpen(false);
    setDefenseDraft('');

    if (isLarger) {
      onUpdatePlan((prev) => ({
        ...prev,
        warSize: nextSize,
        players: prev.players.map((p) => ({ ...p, objective: '' })),
      }));
      return;
    }

    setSelectedIds([]);
    setShowOnlySelected(false);
    setIsSelectingRoster(false);
    onUpdatePlan((prev) => ({
      ...prev,
      warSize: nextSize,
      selectedIds: [],
      showOnlySelected: false,
      players: prev.players.map((p) => ({ ...p, objective: '' })),
    }));
  };

  const handleCancelWarSizeChange = () => {
    setPendingWarSizeChange(null);
  };

  // Ordenar / Mover filas
  const handleMove = (playerId: string, delta: -1 | 1) => {
    if (!isEditorUnlocked) return;
    const currentIndex = plan.players.findIndex((p) => p.id === playerId);
    if (currentIndex === -1) return;

    const visibleIdx = displayedPlayers.findIndex((p) => p.id === playerId);
    const targetVisibleIdx = visibleIdx + delta;
    if (targetVisibleIdx < 0 || targetVisibleIdx >= displayedPlayers.length) return;
    const targetPlayerId = displayedPlayers[targetVisibleIdx].id;
    const targetIndex = plan.players.findIndex((p) => p.id === targetPlayerId);
    if (targetIndex === -1) return;

    const next = [...plan.players];
    const [moved] = next.splice(currentIndex, 1);
    next.splice(targetIndex, 0, moved);
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      players: next,
    }));
  };

  const handleSortAlphabetical = () => {
    if (!isEditorUnlocked) return;
    const nextDirection: 'asc' | 'desc' = sortOrder === 'asc' ? 'desc' : 'asc';
    const sorted = [...plan.players].sort((a, b) => {
      const cmp = normalizePlayerSortKey(a.name).localeCompare(
        normalizePlayerSortKey(b.name),
        'es',
        { sensitivity: 'base' },
      );
      return nextDirection === 'asc' ? cmp : -cmp;
    });
    const orderById = new Map(sorted.map((p, idx) => [p.id, idx]));
    const nextSelectedIds = [...selectedIds].sort(
      (a, b) => (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0),
    );
    setSelectedIds(nextSelectedIds);
    setSortOrder(nextDirection);
    setLineSortOrder(null);
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      selectedIds: nextSelectedIds,
      players: sorted,
    }));
  };

  const handleSortByLine = () => {
    if (!isEditorUnlocked) return;
    const nextLineFirst: 'Def' | 'Atk' = lineSortOrder === 'Def' ? 'Atk' : 'Def';
    const sorted = [...plan.players].sort((a, b) => {
      if (a.line !== b.line) {
        return a.line === nextLineFirst ? -1 : 1;
      }
      return normalizePlayerSortKey(a.name).localeCompare(
        normalizePlayerSortKey(b.name),
        'es',
        { sensitivity: 'base' },
      );
    });
    const orderById = new Map(sorted.map((p, idx) => [p.id, idx]));
    const nextSelectedIds = [...selectedIds].sort(
      (a, b) => (orderById.get(a) ?? 0) - (orderById.get(b) ?? 0),
    );
    setSelectedIds(nextSelectedIds);
    setLineSortOrder(nextLineFirst);
    setSortOrder(null);
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      selectedIds: nextSelectedIds,
      players: sorted,
    }));
  };

  // Selección de lista (Editar lista / checkboxes / Asignar mínimo 5)
  const handleToggleSelectPlayer = (id: string) => {
    const isAlreadySelected = selectedIds.includes(id);
    if (!isAlreadySelected && selectedIds.length >= getBaseCountForSize(plan.warSize)) {
      setShowRosterLimitWarning(true);
      return;
    }

    const nextSelected = isAlreadySelected
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    setSelectedIds(nextSelected);
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      selectedIds: nextSelected,
    }));
  };

  const commitAssignSelected = () => {
    if (selectedCount < 5) return;
    setIsSelectingRoster(false);
    setShowOnlySelected(true);
    setShowSmallRosterWarning(false);
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      selectedIds,
      showOnlySelected: true,
    }));
  };

  const handleAssignSelected = () => {
    if (selectedCount < 5) return;
    const targetPlayers = getBaseCountForSize(plan.warSize);
    if (selectedCount < targetPlayers) {
      setShowSmallRosterWarning(true);
      return;
    }
    commitAssignSelected();
  };

  // Guardar en GitHub (persistiendo selectedIds y showOnlySelected en data/war-plan.json)
  const performSaveAssignments = async () => {
    if (!isEditorUnlocked || isSaving) return;
    setIsSaving(true);
    setSyncNotice(null);

    const cleanedPlayers = plan.players.map((p) => ({
      ...p,
      objective: p.objective.replace(/,\s*$/, '').trim(),
    }));

    const nextPlan: WarPlanSnapshot = {
      ...plan,
      selectedIds,
      showOnlySelected,
      players: cleanedPlayers,
    };

    onUpdatePlan(() => nextPlan);
    setSaveValidationWarning(null);

    try {
      await onSavePlanToGitHub(nextPlan);
      setSyncNotice({
        type: 'ok',
        text: 'Plan guardado en GitHub y publicado para los visitantes.',
      });
    } catch (err) {
      setSyncNotice({
        type: 'err',
        text:
          err instanceof Error
            ? `No se pudo guardar en GitHub: ${err.message}`
            : 'No se pudo guardar en GitHub.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAssignments = () => {
    if (isSelectingRoster || displayedPlayers.length === 0 || isSaving) return;
    const missingBases = getMissingWarBases(displayedPlayers, plan.warSize);
    if (missingAssignmentPlayers.length > 0 || missingBases.length > 0) {
      setSaveValidationWarning({
        missingPlayers: missingAssignmentPlayers,
        missingBases,
      });
      return;
    }
    void performSaveAssignments();
  };

  // Limpiar objetivos con confirmación
  const handleConfirmClearObjectives = () => {
    if (!isEditorUnlocked) return;
    setSyncNotice(null);
    setActiveKeypadPlayerId(null);
    setIsDefenseKeypadOpen(false);
    setDefenseDraft('');
    onUpdatePlan((prev) => ({
      ...prev,
      players: prev.players.map((p) => ({ ...p, objective: '' })),
    }));
    setShowClearConfirmModal(false);
  };

  // Administrador de jugadores
  const handleSetPlayerLine = (playerId: string, nextLine: PlayerLine) => {
    if (!isEditorUnlocked) return;
    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      players: prev.players.map((player) =>
        player.id === playerId ? { ...player, line: nextLine } : player,
      ),
    }));
  };

  const handleRequestSetPlayerLine = (player: WarPlanPlayer, nextLine: PlayerLine) => {
    if (!isEditorUnlocked || player.line === nextLine) return;
    setPendingLineChange({ player, nextLine });
  };

  const handleConfirmLineChange = () => {
    if (!pendingLineChange) return;
    handleSetPlayerLine(pendingLineChange.player.id, pendingLineChange.nextLine);
    setRosterNote(
      `"${pendingLineChange.player.name}" cambió a línea ${pendingLineChange.nextLine}.`,
    );
    setRosterError(null);
    setPendingLineChange(null);
  };

  const handleAddPlayer = (event: FormEvent) => {
    event.preventDefault();
    const cleanedName = newPlayerName.trim();
    if (!cleanedName) {
      setRosterError('Escribe el nick del jugador.');
      setRosterNote(null);
      return;
    }
    if (!newPlayerLine) {
      setRosterError('Selecciona la etiqueta de línea (Def o Atk) antes de agregar.');
      setRosterNote(null);
      return;
    }
    const duplicate = plan.players.some(
      (p) => p.name.trim().toLowerCase() === cleanedName.toLowerCase(),
    );
    if (duplicate) {
      setRosterError('Ese jugador ya existe en la lista permanente.');
      setRosterNote(null);
      return;
    }

    const idBase = cleanedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const id = `${idBase || 'player'}-${Date.now().toString(36)}`;

    setSyncNotice(null);
    onUpdatePlan((prev) => ({
      ...prev,
      players: [
        ...prev.players,
        { id, name: cleanedName, line: newPlayerLine, objective: '' },
      ],
    }));
    setNewPlayerName('');
    setNewPlayerLine(null);
    setRosterError(null);
    setRosterNote(`"${cleanedName}" agregado en línea ${newPlayerLine}.`);
  };

  const handleDeletePlayer = (player: WarPlanPlayer) => {
    if (!isEditorUnlocked) return;
    const nextSelected = selectedIds.filter((id) => id !== player.id);
    const nextShowOnly = Boolean(showOnlySelected && nextSelected.length >= 5);
    setSelectedIds(nextSelected);
    setShowOnlySelected(nextShowOnly);
    setSyncNotice(null);
    if (activeKeypadPlayerId === player.id) {
      setActiveKeypadPlayerId(null);
    }
    onUpdatePlan((prev) => ({
      ...prev,
      selectedIds: nextSelected,
      showOnlySelected: nextShowOnly,
      players: prev.players.filter((p) => p.id !== player.id),
    }));
    setRosterNote(`"${player.name}" eliminado de modo permanente.`);
    setRosterError(null);
  };

  const handleRequestDeletePlayer = (player: WarPlanPlayer) => {
    if (!isEditorUnlocked) return;
    setPendingDeletePlayer(player);
  };

  const handleConfirmDeletePlayer = () => {
    if (!pendingDeletePlayer) return;
    handleDeletePlayer(pendingDeletePlayer);
    setPendingDeletePlayer(null);
  };

  const handleTogglePermanentNameSort = () => {
    setPermanentSort((prev) => (prev === 'name-asc' ? 'name-desc' : 'name-asc'));
  };

  const handleTogglePermanentLineSort = () => {
    setPermanentSort((prev) => (prev === 'line-def' ? 'line-atk' : 'line-def'));
  };

  const handleCopyPreviewText = async () => {
    try {
      await navigator.clipboard.writeText(whatsappPreviewText);
      setCopiedPreview(true);
    } catch {
      setCopiedPreview(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Barra superior coherente con Historial */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#25374d] pb-4">
          <div className="flex items-center gap-3">
            <div
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 border-[#7ea333] bg-gradient-to-br from-[#c6f36b] to-[#84a835] font-display text-sm font-extrabold tracking-tight text-[#0d1607]"
              aria-hidden="true"
            >
              CF
            </div>
            <span className="font-display text-xs font-bold uppercase tracking-[0.14em] text-slate-300 sm:text-sm">
              SALA DE GUERRA · PLANIFICACIÓN TÁCTICA
            </span>
          </div>

          <button
            type="button"
            onClick={onNavigateBack}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-3.5 py-1.5 text-xs font-semibold text-slate-100 transition hover:border-[#c6f36b] hover:text-[#c6f36b]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Historial</span>
          </button>
        </div>

        {/* Banner panorámico Sala de Guerra */}
        <div className="relative overflow-hidden rounded-xl border-2 border-[#334b66] bg-[#0b1422]">
          {!bannerLoadError ? (
            <img
              src="./assets/sala-guerra-banner.jpg"
              alt="Comandantes de guerra y batalla táctica"
              referrerPolicy="no-referrer"
              onError={() => setBannerLoadError(true)}
              className="h-48 w-full object-cover object-[50%_15%] sm:h-[320px] md:h-[390px] lg:h-[460px]"
            />
          ) : (
            <div className="h-48 w-full bg-[radial-gradient(circle_at_60%_30%,rgba(247,170,55,0.22),transparent_55%),linear-gradient(135deg,#0d192b_0%,#0a111d_100%)] sm:h-[320px] md:h-[390px] lg:h-[460px]" />
          )}

          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0a111d] via-[#0a111d]/30 to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0a111d]/85 via-[#0a111d]/25 to-transparent"
            aria-hidden="true"
          />

          <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
            <div className="flex items-center gap-3">
              <img
                src="./assets/escudo-colfor.png"
                alt="Escudo COLOMBIA FORCE"
                className="h-10 w-10 shrink-0 object-contain sm:h-12 sm:w-12"
              />
              <div>
                <h1 className="font-display text-2xl font-extrabold uppercase tracking-tight text-white sm:text-4xl">
                  Sala de Guerra
                </h1>
                <p className="mt-0.5 text-xs font-semibold text-slate-200 tabular-nums sm:text-sm">
                  COLOMBIA FORCE · {plan.warSize}
                </p>
                <p className="mt-0.5 font-mono text-[11px] font-medium text-slate-300 tabular-nums sm:text-xs">
                  {plan.updated_at ? plan.updated_at : 'Sin guardar aún'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </header>

      {isLoading ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-xl border-2 border-[#25374d] bg-[#101c2d]" />
          <div className="h-72 animate-pulse rounded-xl border-2 border-[#25374d] bg-[#101c2d]" />
        </div>
      ) : isEditorUnlocked ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6">
          {/* Columna izquierda: Alineación + Administrador de jugadores */}
          <div className="min-w-0 space-y-5 lg:col-span-7">
            <section
              aria-label="Alineación y asignación de objetivos"
              className="rounded-xl border-2 border-[#334b66] bg-[#101c2d]"
            >
              {/* Encabezado de Alineación */}
              <div className="space-y-3 border-b-2 border-[#25374d] p-3.5 sm:p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Users className="h-4 w-4 shrink-0 text-[#c6f36b]" />
                    <div className="min-w-0">
                      <h2 className="font-display text-base font-extrabold uppercase tracking-tight text-white">
                        Alineación
                      </h2>
                      <p className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums">
                        {isSelectingRoster
                          ? `${selectedCount} seleccionados (mínimo 5)`
                          : `${stats.total} jugadores · ${stats.assigned} asignados · ${stats.waiting} en espera`}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowHelpModal(true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#3b5573] bg-[#0b1422] px-2.5 py-1 text-xs font-semibold text-slate-300 transition hover:border-[#f7aa37] hover:text-[#f7aa37]"
                  >
                    <HelpCircle className="h-3.5 w-3.5" />
                    <span>Ayuda</span>
                  </button>
                </div>

                {/* Tamaño de guerra + Botón Defensa */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1f3045] pt-3">
                  <div>
                    <span className="block text-[10px] font-bold uppercase tracking-[0.11em] text-slate-400">
                      Tamaño de guerra
                    </span>
                    <div className="mt-1 inline-flex flex-wrap rounded-lg border-2 border-[#334b66] bg-[#0b1422] p-0.5">
                      {WAR_PLAN_SIZES.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => handleSizeChange(item.value)}
                          className={`rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition whitespace-nowrap ${
                            plan.warSize === item.value
                              ? 'bg-[#c6f36b] text-[#111c08]'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {item.value}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-400">
                      Línea Defensiva ({activeDefensePlayers.length}):
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveKeypadPlayerId(null);
                        setIsDefenseKeypadOpen((prev) => !prev);
                      }}
                      disabled={activeDefensePlayers.length === 0}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        isDefenseKeypadOpen
                          ? 'border-rose-400 bg-rose-500/25 text-rose-200'
                          : 'border-rose-400/60 bg-rose-500/15 text-rose-300 hover:border-rose-400 hover:bg-rose-500/25 hover:text-rose-200'
                      }`}
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>Defensa</span>
                    </button>
                  </div>
                </div>

                {/* Panel inline de Defensa con teclado numérico y directivas */}
                {isDefenseKeypadOpen && activeDefensePlayers.length > 0 && (
                  <div className="rounded-lg border-2 border-rose-400/40 bg-[#0b1422] p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-300">
                        Asignar objetivo a Línea Defensiva ({activeDefensePlayers.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleApplyDefenseObjective('')}
                        disabled={!defenseDraft}
                        className="rounded border border-[#3b5573] bg-[#101c2d] px-2 py-0.5 text-[11px] font-semibold text-slate-300 transition hover:border-rose-400/70 hover:text-rose-200 disabled:opacity-40"
                      >
                        Limpiar Defensa
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="none"
                      readOnly={isCoarsePointer}
                      value={defenseDraft}
                      onKeyDown={(e) =>
                        handleObjectiveKeyDown(
                          e,
                          defenseDraft,
                          handleApplyDefenseObjective,
                        )
                      }
                      onChange={(e) =>
                        handleApplyDefenseObjective(
                          formatObjectiveInput(defenseDraft, e.target.value),
                        )
                      }
                      placeholder="Objetivo Defensivos (ej. 1, 2, 3, 4, 5)"
                      className="touch-manipulation w-full rounded-lg border-2 border-rose-400/60 bg-[#0a111d] px-3 py-1.5 font-mono text-base font-semibold text-[#ecfccb] placeholder:text-slate-500 focus:border-rose-400 focus:outline-none md:text-[13px]"
                    />
                    {renderObjectiveKeypad(
                      defenseDraft,
                      handleApplyDefenseObjective,
                      () => setIsDefenseKeypadOpen(false),
                    )}
                  </div>
                )}

                {/* Botones de acción: Editar lista, Asignar y Guardar agrupados en una línea */}
                <div className="flex flex-col gap-2 border-t border-[#1f3045] pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSortAlphabetical}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 px-2.5 py-1.5 text-xs font-semibold transition ${
                        sortOrder
                          ? 'border-[#c6f36b] bg-[#c6f36b]/15 text-[#c6f36b]'
                          : 'border-[#3b5573] bg-[#0b1422] text-slate-200 hover:border-[#c6f36b] hover:text-white'
                      }`}
                      title="Organizar jugadores alfabéticamente"
                    >
                      {sortOrder === 'asc' ? (
                        <ArrowUpZA className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowDownAZ className="h-3.5 w-3.5" />
                      )}
                      <span>{sortOrder === 'asc' ? 'Ordenar Z-A' : 'Ordenar A-Z'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowClearConfirmModal(true)}
                      disabled={assignedCount === 0}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 border-[#3b5573] bg-[#0b1422] px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-rose-400/70 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      <span>Limpiar objetivos</span>
                    </button>
                  </div>

                  <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => setShowEditListModal(true)}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 px-2.5 py-1.5 text-xs font-semibold transition ${
                        isSelectingRoster
                          ? 'border-[#f7aa37] bg-[#f7aa37]/15 text-[#f7aa37]'
                          : 'border-[#3b5573] bg-[#0b1422] text-slate-200 hover:border-[#f7aa37] hover:text-[#f7aa37]'
                      }`}
                    >
                      <ListChecks className="h-3.5 w-3.5 shrink-0" />
                      <span>Editar lista</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleAssignSelected}
                      disabled={selectedCount < 5}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-2.5 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <UserCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>Asignar</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleSaveAssignments}
                      disabled={isSelectingRoster || displayedPlayers.length === 0 || isSaving}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border-2 px-2.5 py-1.5 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        !hasUnsavedChanges
                          ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                          : 'border-[#c6f36b] bg-[#122033] text-[#c6f36b] hover:bg-[#c6f36b] hover:text-[#111c08]'
                      }`}
                    >
                      {!hasUnsavedChanges ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Save className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {isSaving
                          ? 'Guardando…'
                          : !hasUnsavedChanges
                            ? 'Guardado'
                            : 'Guardar'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Lista móvil (< md): tarjetas compactas con input inline + teclado */}
              <div className="md:hidden">
                {displayedPlayers.length === 0 ? (
                  <div className="px-4 py-8 text-center text-sm text-slate-400">
                    No hay jugadores en la lista actual.
                  </div>
                ) : (
                  displayedPlayers.map((player, index) => {
                    const isSelected = selectedSet.has(player.id);
                    const isKeypadActive = activeKeypadPlayerId === player.id;
                    const lineColorClass =
                      player.line === 'Def' ? 'text-rose-400' : 'text-blue-400';

                    return (
                      <div
                        key={player.id}
                        className={`space-y-2 border-b border-[#1f3045] p-3.5 last:border-b-0 ${
                          isSelectingRoster && isSelected ? 'bg-[#c6f36b]/10' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            {isSelectingRoster && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => handleToggleSelectPlayer(player.id)}
                                aria-label={`Incluir a ${player.name} en la guerra`}
                                className="h-4 w-4 shrink-0 rounded border-[#3b5573] bg-[#0b1422] accent-[#c6f36b]"
                              />
                            )}
                            <span className="font-mono text-xs text-slate-500 tabular-nums">
                              #{index + 1}
                            </span>
                            <span className="truncate font-display text-[16px] font-bold tracking-tight text-white">
                              {player.name}
                            </span>
                            <span
                              className={`shrink-0 font-mono text-[13px] font-semibold ${lineColorClass}`}
                            >
                              {player.line}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMove(player.id, -1)}
                              disabled={index === 0}
                              className="rounded p-1.5 text-slate-400 hover:bg-[#172840] hover:text-white disabled:opacity-30"
                              title="Subir"
                              aria-label={`Subir a ${player.name}`}
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMove(player.id, 1)}
                              disabled={index === displayedPlayers.length - 1}
                              className="rounded p-1.5 text-slate-400 hover:bg-[#172840] hover:text-white disabled:opacity-30"
                              title="Bajar"
                              aria-label={`Bajar a ${player.name}`}
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleObjectiveChange(player.id, '')}
                              disabled={!player.objective}
                              className="rounded p-1.5 text-slate-400 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-30"
                              title="Limpiar asignación"
                              aria-label={`Limpiar asignación de ${player.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <input
                            type="text"
                            inputMode="none"
                            readOnly={isCoarsePointer}
                            value={player.objective}
                            onFocus={() => {
                              setIsDefenseKeypadOpen(false);
                              setActiveKeypadPlayerId(player.id);
                            }}
                            onClick={() => {
                              setIsDefenseKeypadOpen(false);
                              setActiveKeypadPlayerId(player.id);
                            }}
                            onKeyDown={(e) =>
                              handleObjectiveKeyDown(e, player.objective, (next) =>
                                handleObjectiveChange(player.id, next),
                              )
                            }
                            onChange={(e) =>
                              handleObjectiveChange(
                                player.id,
                                formatObjectiveInput(player.objective, e.target.value),
                              )
                            }
                            placeholder="Objetivo (ej. 1, 5)"
                            className={`touch-manipulation w-full rounded-lg border-2 bg-[#0b1422] px-3 py-1.5 font-mono text-base font-semibold text-[#ecfccb] placeholder:text-slate-500 focus:outline-none md:text-[13px] ${
                              isKeypadActive
                                ? 'border-[#c6f36b]'
                                : 'border-[#2a3f59] focus:border-[#c6f36b]'
                            }`}
                          />
                          {isKeypadActive &&
                            renderObjectiveKeypad(
                              player.objective,
                              (next) => handleObjectiveChange(player.id, next),
                              () => setActiveKeypadPlayerId(null),
                            )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Tabla Tablet & Desktop (>= md) manteniendo columnas PARCEROS | LINEA | OBJETIVO + acciones */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b-2 border-[#25374d] bg-[#0b1422] text-[11px] font-bold uppercase tracking-[0.11em] text-slate-400">
                      <th className="w-10 px-3 py-2.5 text-center">#</th>
                      <th className="px-3 py-2.5">PARCEROS</th>
                      <th className="w-20 px-2 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={handleSortByLine}
                          className={`inline-flex items-center justify-center gap-1 transition hover:text-white ${
                            lineSortOrder ? 'text-[#c6f36b]' : ''
                          }`}
                        >
                          <span>LINEA</span>
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-center">OBJETIVO</th>
                      <th className="w-24 px-3 py-2.5 text-right">ACCIONES</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedPlayers.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-10 text-center text-sm text-slate-400"
                        >
                          No hay jugadores en la lista actual.
                        </td>
                      </tr>
                    ) : (
                      displayedPlayers.map((player, index) => {
                        const isSelected = selectedSet.has(player.id);
                        const isKeypadActive = activeKeypadPlayerId === player.id;
                        const lineColorClass =
                          player.line === 'Def' ? 'text-rose-400' : 'text-blue-400';

                        return (
                          <tr
                            key={player.id}
                            className={`border-b border-[#1f3045] align-top last:border-b-0 transition-[background-color] duration-150 hover:bg-[#132236]/75 ${
                              isSelectingRoster && isSelected ? 'bg-[#c6f36b]/10' : ''
                            }`}
                          >
                            <td className="px-3 py-3 text-center font-mono text-xs text-slate-500 tabular-nums">
                              {index + 1}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2">
                                {isSelectingRoster && (
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => handleToggleSelectPlayer(player.id)}
                                    aria-label={`Incluir a ${player.name} en la guerra`}
                                    className="h-4 w-4 shrink-0 rounded border-[#3b5573] bg-[#0b1422] accent-[#c6f36b]"
                                  />
                                )}
                                <span className="font-display text-[16px] font-bold tracking-tight text-[#ffffff] break-words">
                                  {player.name}
                                </span>
                              </div>
                            </td>
                            <td className="px-2 py-3 text-center">
                              <span
                                className={`inline-block font-mono text-[13px] font-semibold ${lineColorClass}`}
                              >
                                {player.line}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="text"
                                inputMode="none"
                                readOnly={isCoarsePointer}
                                value={player.objective}
                                onFocus={() => {
                                  setIsDefenseKeypadOpen(false);
                                  setActiveKeypadPlayerId(player.id);
                                }}
                                onClick={() => {
                                  setIsDefenseKeypadOpen(false);
                                  setActiveKeypadPlayerId(player.id);
                                }}
                                onKeyDown={(e) =>
                                  handleObjectiveKeyDown(e, player.objective, (next) =>
                                    handleObjectiveChange(player.id, next),
                                  )
                                }
                                onChange={(e) =>
                                  handleObjectiveChange(
                                    player.id,
                                    formatObjectiveInput(player.objective, e.target.value),
                                  )
                                }
                                placeholder="ej. 1, 5"
                                className={`touch-manipulation w-full rounded-lg border bg-[#0b1422] px-2.5 py-1.5 text-center font-mono text-base font-semibold text-[#ecfccb] placeholder:text-slate-600 focus:outline-none md:text-[13px] ${
                                  isKeypadActive
                                    ? 'border-[#c6f36b]'
                                    : 'border-[#2a3f59] focus:border-[#c6f36b]'
                                }`}
                              />
                              {isKeypadActive &&
                                renderObjectiveKeypad(
                                  player.objective,
                                  (next) => handleObjectiveChange(player.id, next),
                                  () => setActiveKeypadPlayerId(null),
                                )}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleMove(player.id, -1)}
                                  disabled={index === 0}
                                  className="rounded p-1 text-slate-400 hover:bg-[#172840] hover:text-white disabled:opacity-30"
                                  title="Subir"
                                  aria-label={`Subir a ${player.name}`}
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMove(player.id, 1)}
                                  disabled={index === displayedPlayers.length - 1}
                                  className="rounded p-1 text-slate-400 hover:bg-[#172840] hover:text-white disabled:opacity-30"
                                  title="Bajar"
                                  aria-label={`Bajar a ${player.name}`}
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleObjectiveChange(player.id, '')}
                                  disabled={!player.objective}
                                  className="rounded p-1 text-slate-400 hover:bg-rose-950/40 hover:text-rose-300 disabled:opacity-30"
                                  title="Limpiar asignación"
                                  aria-label={`Limpiar asignación de ${player.name}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Administrador de jugadores debajo de Alineación */}
            <section
              aria-label="Administrador de jugadores"
              className="space-y-4 rounded-xl border-2 border-[#334b66] bg-[#101c2d] p-4"
            >
              <div>
                <h2 className="font-display text-base font-extrabold uppercase tracking-tight text-white">
                  Administrador de jugadores
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Agrega parceros nuevos con su línea de juego (Def o Atk).
                </p>
              </div>

              <form onSubmit={handleAddPlayer} className="flex flex-wrap items-end gap-3">
                <div className="grid min-w-[200px] flex-1 gap-1.5 sm:max-w-xs">
                  <label
                    htmlFor="new-player-name"
                    className="text-[11px] font-bold uppercase tracking-[0.09em] text-slate-400"
                  >
                    Agregar jugador
                  </label>
                  <input
                    id="new-player-name"
                    type="text"
                    value={newPlayerName}
                    onChange={(e) => {
                      setNewPlayerName(e.target.value);
                      setRosterError(null);
                      setRosterNote(null);
                    }}
                    placeholder="Nick del jugador…"
                    autoComplete="off"
                    className="touch-manipulation w-full rounded-lg border-2 border-[#3b5573] bg-[#0b1422] px-3 py-2 text-base text-white placeholder:text-slate-500 transition focus:border-[#c6f36b] focus:outline-none sm:text-sm"
                  />
                </div>

                <div className="grid gap-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-[0.09em] text-slate-400">
                    Línea *
                  </span>
                  <div
                    className="inline-flex rounded-lg border-2 border-[#3b5573] bg-[#0b1422] p-0.5"
                    role="group"
                    aria-label="Seleccionar etiqueta de línea"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setNewPlayerLine('Def');
                        setRosterError(null);
                      }}
                      className={`rounded-md px-3 py-1.5 font-mono text-xs font-bold transition ${
                        newPlayerLine === 'Def'
                          ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-400/60'
                          : 'text-slate-400 hover:text-rose-300'
                      }`}
                    >
                      Def
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewPlayerLine('Atk');
                        setRosterError(null);
                      }}
                      className={`rounded-md px-3 py-1.5 font-mono text-xs font-bold transition ${
                        newPlayerLine === 'Atk'
                          ? 'bg-blue-500/25 text-blue-300 ring-1 ring-blue-400/60'
                          : 'text-slate-400 hover:text-blue-300'
                      }`}
                    >
                      Atk
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-2 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Agregar</span>
                </button>
              </form>

              {rosterError && <p className="text-xs text-rose-300">{rosterError}</p>}
              {rosterNote && <p className="text-xs text-[#c6f36b]">{rosterNote}</p>}

              <div className="border-t border-[#23354b] pt-3">
                <p className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.09em] text-slate-400">
                  Lista permanente ({plan.players.length} jugadores)
                </p>

                <div className="overflow-hidden rounded-xl border border-[#2a3f59] bg-[#0b1422]">
                  {/* Cabecera con botones sobre la columna de jugadores y de línea */}
                  <div className="flex items-center justify-between gap-2 border-b border-[#23354b] bg-[#101c2d] px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={handleTogglePermanentNameSort}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-bold transition ${
                          permanentSort === 'name-asc' || permanentSort === 'name-desc'
                            ? 'border-[#c6f36b] bg-[#c6f36b]/15 text-[#c6f36b]'
                            : 'border-[#3b5573] bg-[#0b1422] text-slate-200 hover:border-[#c6f36b] hover:text-white'
                        }`}
                      >
                        {permanentSort === 'name-asc' ? (
                          <ArrowUpZA className="h-3 w-3" />
                        ) : (
                          <ArrowDownAZ className="h-3 w-3" />
                        )}
                        <span>
                          {permanentSort === 'name-asc' ? 'Ordenar Z-A' : 'Ordenar A-Z'}
                        </span>
                      </button>
                    </div>

                    <div className="flex shrink-0 items-center justify-center">
                      <button
                        type="button"
                        onClick={handleTogglePermanentLineSort}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] font-bold transition ${
                          permanentSort === 'line-def' || permanentSort === 'line-atk'
                            ? 'border-[#c6f36b] bg-[#c6f36b]/15 text-[#c6f36b]'
                            : 'border-[#3b5573] bg-[#0b1422] text-slate-200 hover:border-[#c6f36b] hover:text-white'
                        }`}
                      >
                        <ArrowUpDown className="h-3 w-3" />
                        <span>Def-Atk</span>
                      </button>
                    </div>

                    <span className="w-7 shrink-0" aria-hidden="true" />
                  </div>

                  <div>
                    {sortedPermanentPlayers.map((player) => (
                      <div
                        key={player.id}
                        className="flex items-center justify-between gap-2 border-b border-[#1f3045] px-3 py-2 last:border-b-0"
                      >
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[#f7aa37]">
                          {player.name}
                        </span>

                        <div
                          className="inline-flex shrink-0 rounded border border-[#2a3f59] bg-[#101c2d] p-0.5"
                          role="group"
                          aria-label={`Etiqueta de ${player.name}`}
                        >
                          <button
                            type="button"
                            onClick={() => handleRequestSetPlayerLine(player, 'Def')}
                            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                              player.line === 'Def'
                                ? 'bg-rose-500/25 text-rose-300'
                                : 'text-slate-500 hover:text-rose-300'
                            }`}
                          >
                            Def
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestSetPlayerLine(player, 'Atk')}
                            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                              player.line === 'Atk'
                                ? 'bg-blue-500/25 text-blue-300'
                                : 'text-slate-500 hover:text-blue-300'
                            }`}
                          >
                            Atk
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRequestDeletePlayer(player)}
                          title={`Eliminar a ${player.name}`}
                          aria-label={`Eliminar a ${player.name}`}
                          className="w-7 shrink-0 rounded p-1 text-center text-slate-400 transition hover:bg-rose-950/40 hover:text-rose-300"
                        >
                          <Trash2 className="mx-auto h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Columna derecha: Vista previa de Reporte y WhatsApp + Compartir */}
          <div className="min-w-0 lg:col-span-5">
            <aside
              aria-label="Vista previa de Reporte y WhatsApp"
              className="rounded-xl border-2 border-[#334b66] bg-[#101c2d] p-4 sm:p-5 lg:sticky lg:top-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-extrabold uppercase tracking-tight text-white">
                    Reporte y WhatsApp
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {isReadyToShare
                      ? 'Plan guardado y listo para compartir (PNG y WhatsApp)'
                      : assignedCount === 0
                        ? 'Asigna al menos un objetivo para compartir'
                        : 'Presiona Guardar para habilitar el menú Compartir'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!isReadyToShare}
                  onClick={() => setIsShareOpen(true)}
                  title={
                    isReadyToShare
                      ? 'Abrir menú Compartir (PNG y WhatsApp)'
                      : 'Presiona Guardar para habilitar Compartir'
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#f7aa37] bg-[#f7aa37] px-3.5 py-2 text-xs font-bold text-[#1a1103] transition hover:bg-[#fbbf5e] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>Compartir</span>
                </button>
              </div>

              {syncNotice && (
                <div
                  className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                    syncNotice.type === 'ok'
                      ? 'border-emerald-400/50 bg-emerald-950/30 text-emerald-300'
                      : 'border-rose-400/50 bg-rose-950/30 text-rose-300'
                  }`}
                >
                  {syncNotice.text}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border-2 border-[#334b66] bg-[#0b1422] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('report')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                      previewTab === 'report'
                        ? 'bg-[#c6f36b] text-[#111c08]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    <span>Reporte</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('whatsapp')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${
                      previewTab === 'whatsapp'
                        ? 'bg-[#c6f36b] text-[#111c08]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>WhatsApp</span>
                  </button>
                </div>

                {previewTab === 'whatsapp' && reportEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={handleCopyPreviewText}
                    className="inline-flex items-center gap-1 rounded-md border border-[#3b5573] bg-[#0b1422] px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-[#c6f36b]"
                  >
                    {copiedPreview ? (
                      <>
                        <Check className="h-3 w-3 text-[#c6f36b]" />
                        <span className="text-[#c6f36b]">Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copiar texto</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {previewTab === 'report' ? (
                <div className="mt-3 max-h-[520px] overflow-auto rounded-xl border border-[#25374d] bg-[#0f1b2b]">
                  <table className="w-full table-fixed border-collapse text-left">
                    <thead>
                      <tr className="border-b-2 border-[#25374d] bg-[#0b1422] text-[10px] font-bold uppercase tracking-[0.11em] text-slate-400">
                        <th className="w-[40%] px-3 py-2.5">PARCEROS</th>
                        <th className="w-[18%] px-2 py-2.5 text-center">LINEA</th>
                        <th className="w-[42%] px-3 py-2.5 text-center">OBJETIVO</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={3}
                            className="px-4 py-8 text-center text-xs text-slate-400"
                          >
                            Aún no hay asignaciones para previsualizar.
                          </td>
                        </tr>
                      ) : (
                        reportEntries.map((entry) => (
                          <tr
                            key={`${entry.name}-${entry.line}`}
                            className="border-b border-[#1f3045] last:border-b-0"
                          >
                            <td className="px-3 py-2 font-display text-[15px] font-bold text-[#ffffff] break-words">
                              {entry.name}
                            </td>
                            <td className="px-2 py-2 text-center">
                              <span
                                className={`font-mono text-[13px] font-semibold ${
                                  entry.line === 'Def' ? 'text-rose-400' : 'text-blue-400'
                                }`}
                              >
                                {entry.line}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-center font-mono text-[13px] font-semibold text-[#ecfccb] tabular-nums break-words">
                              {entry.objective}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <pre className="mt-3 max-h-[520px] overflow-auto rounded-xl border border-[#25374d] bg-[#0b1422] p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-200">
                  {whatsappPreviewText}
                </pre>
              )}
            </aside>
          </div>
        </div>
      ) : (
        /* Vista visitante restringida: solo tabla de solo lectura + Compartir (+ Historial en barra superior) */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[#334b66] bg-[#101c2d] px-4 py-3">
            <div>
              <h2 className="font-display text-base font-extrabold uppercase tracking-tight text-white">
                Asignaciones de Guerra · {plan.warSize}
              </h2>
              <p className="text-xs text-slate-400">
                {visitorPlayers.length > 0
                  ? `${visitorPlayers.length} jugadores con objetivo asignado`
                  : 'Aún no hay asignaciones publicadas'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setIsShareOpen(true)}
              disabled={visitorPlayers.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#f7aa37] bg-[#f7aa37] px-3.5 py-2 text-xs font-bold text-[#1a1103] transition hover:bg-[#fbbf5e] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Compartir</span>
            </button>
          </div>

          <section
            aria-label="Tabla de asignaciones de guerra"
            className="overflow-hidden rounded-xl border-2 border-[#334b66] bg-[#0f1b2b]"
          >
            <table className="w-full table-fixed border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-[#25374d] bg-[#101c2d] text-[11px] font-bold uppercase tracking-[0.11em] text-slate-400">
                  <th className="w-[38%] px-3 py-3 sm:w-[36%] sm:px-5">PARCEROS</th>
                  <th className="w-[16%] px-1 py-3 text-center sm:px-3">LINEA</th>
                  <th className="w-[46%] px-3 py-3 text-center sm:w-[48%] sm:px-5">
                    OBJETIVO
                  </th>
                </tr>
              </thead>
              <tbody>
                {visitorPlayers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3}
                      className="px-4 py-10 text-center text-sm text-slate-400"
                    >
                      No hay asignaciones registradas por el momento.
                    </td>
                  </tr>
                ) : (
                  visitorPlayers.map((player) => {
                    const lineColorClass =
                      player.line === 'Def' ? 'text-rose-400' : 'text-blue-400';
                    return (
                      <tr
                        key={player.id}
                        className="border-b border-[#1f3045] last:border-b-0"
                      >
                        <td className="px-3 py-2.5 sm:px-5">
                          <span className="block font-display text-[16px] font-bold tracking-tight text-[#ffffff] break-words">
                            {player.name}
                          </span>
                        </td>
                        <td className="px-1 py-2.5 text-center sm:px-3">
                          <span
                            className={`inline-block font-mono text-[13px] font-semibold ${lineColorClass}`}
                          >
                            {player.line}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center sm:px-5">
                          <span className="block font-mono text-[13px] font-semibold text-[#ecfccb] tabular-nums break-words">
                            {player.objective}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Menú Compartir de Colombia Force (PNG y WhatsApp) */}
      <WarPlanShareModal
        isOpen={isShareOpen}
        players={isEditorUnlocked ? displayedPlayers : visitorPlayers}
        warSize={plan.warSize}
        onClose={() => setIsShareOpen(false)}
      />

      {/* Modal: Editar lista de guerra */}
      {showEditListModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-list-modal-title"
          onClick={() => setShowEditListModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="edit-list-modal-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Editar lista de guerra
              </h3>
              <button
                type="button"
                onClick={() => setShowEditListModal(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              Podrá editar la lista actual o eliminar por completo a los jugadores seleccionados previamente, en tal caso tendrá que realizar una nueva lista para futuras asignaciones.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsSelectingRoster(true);
                  setShowOnlySelected(false);
                  setShowEditListModal(false);
                  onUpdatePlan((prev) => ({
                    ...prev,
                    selectedIds,
                    showOnlySelected: false,
                  }));
                }}
                className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
              >
                Editar
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedIds([]);
                  setIsSelectingRoster(true);
                  setShowOnlySelected(false);
                  setShowEditListModal(false);
                  onUpdatePlan((prev) => ({
                    ...prev,
                    selectedIds: [],
                    showOnlySelected: false,
                  }));
                }}
                className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-4 py-1.5 text-xs font-bold text-rose-300 transition hover:bg-rose-500/25"
              >
                Eliminar
              </button>

              <button
                type="button"
                onClick={() => setShowEditListModal(false)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Limpiar objetivos con confirmación */}
      {showClearConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-objectives-title"
          onClick={() => setShowClearConfirmModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="clear-objectives-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Limpiar asignaciones
              </h3>
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              Está a punto de eliminar las asignaciones realizadas, no se eliminan los jugadores listados, solo las asignaciones.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleConfirmClearObjectives}
                className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-bold text-white transition hover:bg-rose-500"
              >
                Continuar
              </button>

              <button
                type="button"
                onClick={() => setShowClearConfirmModal(false)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Ayuda */}
      {showHelpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="warroom-help-title"
          onClick={() => setShowHelpModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="warroom-help-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Ayuda · Sala de Guerra
              </h3>
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ayuda"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <ol className="mt-3 space-y-2 text-sm leading-relaxed text-slate-200">
              <li>
                1. Presione Editar lista, seleccione los jugadores activos en guerra en su respectivo check box. La lista se guarda de modo permanente y puede ser editada en futuras guerras si hay cambios en la alineación.
              </li>
              <li>2. Presione Asignar cuando haya terminado la selección.</li>
              <li>
                3. Toca campo de Objetivo para asignaciones individuales o usa el botón Defensa para asignación múltiple a todos los defensivos para que sigan las mismas instrucciones.
              </li>
              <li>
                4. Presione Guardar una vez terminado para habilitar la opción Compartir mediante WhatsApp.
              </li>
            </ol>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowHelpModal(false)}
                className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Advertencia al asignar menos jugadores que el tamaño de guerra */}
      {showSmallRosterWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="small-roster-warning-title"
          onClick={() => setShowSmallRosterWarning(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="small-roster-warning-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Alineación incompleta
              </h3>
              <button
                type="button"
                onClick={() => setShowSmallRosterWarning(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              El número de jugadores seleccionados es menor al tamaño de guerra.
            </p>
            <p className="mt-1.5 font-mono text-xs text-slate-400">
              Seleccionados: {selectedCount} / {getBaseCountForSize(plan.warSize)} ({plan.warSize})
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={commitAssignSelected}
                className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
              >
                Continuar
              </button>

              <button
                type="button"
                onClick={() => setShowSmallRosterWarning(false)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Advertencia al superar el límite de jugadores del tamaño de guerra */}
      {showRosterLimitWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="roster-limit-warning-title"
          onClick={() => setShowRosterLimitWarning(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="roster-limit-warning-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                ADVERTENCIA
              </h3>
              <button
                type="button"
                onClick={() => setShowRosterLimitWarning(false)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              El limite de jugadores ya fue alcanzado para el tamaño de guerra establecido. Cambie el tamaño de guerra o reajuste las asignaciones.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRosterLimitWarning(false)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Jugadores y/o bases sin asignación al presionar Guardar */}
      {saveValidationWarning && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-validation-warning-title"
          onClick={() => setSaveValidationWarning(null)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {saveValidationWarning.missingPlayers.length > 0 &&
            saveValidationWarning.missingBases.length > 0 ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <h3
                    id="save-validation-warning-title"
                    className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
                  >
                    Jugadores sin asignación
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSaveValidationWarning(null)}
                    className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                    aria-label="Cerrar ventana"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div>
                  <p className="text-sm leading-relaxed text-slate-300">
                    {saveValidationWarning.missingPlayers.length === 1
                      ? 'Falta asignar objetivo al siguiente jugador:'
                      : 'Faltan por asignación los siguientes jugadores:'}
                  </p>
                  <ul className="mt-2 max-h-36 space-y-1 overflow-auto rounded-lg border border-[#25374d] bg-[#0a111d] px-3 py-2 text-xs font-semibold text-slate-200">
                    {saveValidationWarning.missingPlayers.map((player) => (
                      <li key={player.id}>• {player.name}</li>
                    ))}
                  </ul>
                </div>

                <div className="border-t border-[#25374d] pt-3">
                  <h4 className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]">
                    BASES SIN ASIGNACIÓN
                  </h4>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                    {saveValidationWarning.missingBases.length === 1
                      ? 'Falta asignar la siguiente base:'
                      : 'Faltan asignar las siguientes bases:'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 rounded-lg border border-[#25374d] bg-[#0a111d] px-3 py-2">
                    {saveValidationWarning.missingBases.map((baseNum) => (
                      <span
                        key={baseNum}
                        className="inline-flex min-w-[30px] items-center justify-center rounded border border-[#3b5573] bg-[#101c2d] px-2 py-0.5 font-mono text-xs font-semibold text-slate-200 tabular-nums"
                      >
                        {baseNum}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    En caso de haber asignado ataques libres puede ignorar y continuar o salir para reasignar.
                  </p>
                </div>
              </div>
            ) : saveValidationWarning.missingPlayers.length > 0 ? (
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3
                    id="save-validation-warning-title"
                    className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
                  >
                    Jugadores sin asignación
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSaveValidationWarning(null)}
                    className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                    aria-label="Cerrar ventana"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                  {saveValidationWarning.missingPlayers.length === 1
                    ? 'Falta asignar objetivo al siguiente jugador:'
                    : 'Faltan por asignación los siguientes jugadores:'}
                </p>

                <ul className="mt-2.5 max-h-48 space-y-1 overflow-auto rounded-lg border border-[#25374d] bg-[#0a111d] px-3 py-2 text-xs font-semibold text-slate-200">
                  {saveValidationWarning.missingPlayers.map((player) => (
                    <li key={player.id}>• {player.name}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h3
                    id="save-validation-warning-title"
                    className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
                  >
                    BASES SIN ASIGNACIÓN
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSaveValidationWarning(null)}
                    className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                    aria-label="Cerrar ventana"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                  {saveValidationWarning.missingBases.length === 1
                    ? 'Falta asignar la siguiente base:'
                    : 'Faltan asignar las siguientes bases:'}
                </p>

                <div className="mt-2.5 flex flex-wrap gap-1.5 rounded-lg border border-[#25374d] bg-[#0a111d] px-3 py-2">
                  {saveValidationWarning.missingBases.map((baseNum) => (
                    <span
                      key={baseNum}
                      className="inline-flex min-w-[30px] items-center justify-center rounded border border-[#3b5573] bg-[#101c2d] px-2 py-0.5 font-mono text-xs font-semibold text-slate-200 tabular-nums"
                    >
                      {baseNum}
                    </span>
                  ))}
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
                  En caso de haber asignado ataques libres puede ignorar y continuar o salir para reasignar.
                </p>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void performSaveAssignments()}
                className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
              >
                Continuar
              </button>

              <button
                type="button"
                onClick={() => setSaveValidationWarning(null)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                Salir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar cambio de línea Def/Atk en Lista permanente */}
      {pendingLineChange && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-line-change-title"
          onClick={() => setPendingLineChange(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="confirm-line-change-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Cambiar línea Def-Atk
              </h3>
              <button
                type="button"
                onClick={() => setPendingLineChange(null)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              Esta a punto de cambiar el modo Def-Atk del jugador, desea continuar.
            </p>
            <p className="mt-2 font-mono text-xs font-semibold text-slate-200">
              {pendingLineChange.player.name}: {pendingLineChange.player.line} → {pendingLineChange.nextLine}
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleConfirmLineChange}
                className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
              >
                SI
              </button>

              <button
                type="button"
                onClick={() => setPendingLineChange(null)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                NO
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar eliminación de Parcero en Lista permanente */}
      {pendingDeletePlayer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-player-title"
          onClick={() => setPendingDeletePlayer(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="confirm-delete-player-title"
                className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
              >
                Eliminar Parcero
              </h3>
              <button
                type="button"
                onClick={() => setPendingDeletePlayer(null)}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                aria-label="Cerrar ventana"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              Esta a punto de eliminar a un Parcero, desea continuar.
            </p>
            <p className="mt-2 font-display text-sm font-bold text-white">
              {pendingDeletePlayer.name}
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleConfirmDeletePlayer}
                className="rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-bold text-white transition hover:bg-rose-500"
              >
                SI
              </button>

              <button
                type="button"
                onClick={() => setPendingDeletePlayer(null)}
                className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
              >
                NO
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Advertencia al cambiar tamaño de guerra */}
      {pendingWarSizeChange && (() => {
        const isLargerWarSizeChange =
          getBaseCountForSize(pendingWarSizeChange) >
          getBaseCountForSize(plan.warSize);
        const selectedLabel =
          selectedCount === 1
            ? '1 jugador seleccionado'
            : `${selectedCount} jugadores seleccionados`;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="war-size-change-warning-title"
            onClick={handleCancelWarSizeChange}
          >
            <div
              className="w-full max-w-md overflow-hidden rounded-2xl border-2 border-[#3b5573] bg-[#0d1726] shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#25374d] px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-[#f7aa37]" />
                  <h2
                    id="war-size-change-warning-title"
                    className="font-display text-lg font-extrabold uppercase tracking-tight text-[#f7aa37]"
                  >
                    Cambiar tamaño de guerra
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={handleCancelWarSizeChange}
                  aria-label="Cerrar advertencia"
                  className="rounded-lg p-1 text-slate-400 transition hover:bg-[#16253b] hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="px-5 py-4">
                <p className="text-sm leading-relaxed text-slate-300">
                  El tamaño actual es <strong className="text-white">{plan.warSize}</strong>, con{' '}
                  <strong className="text-white">{selectedLabel}</strong>. ¿Desea cambiar a{' '}
                  <strong className="text-[#c6f36b]">{pendingWarSizeChange}</strong>?{' '}
                  {isLargerWarSizeChange
                    ? 'Las asignaciones previas se eliminarán y se conservarán los jugadores seleccionados anteriormente.'
                    : 'Se eliminarán la selección previa de jugadores y sus asignaciones.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#25374d] bg-[#0b1320] px-5 py-3.5">
                <button
                  type="button"
                  onClick={handleConfirmWarSizeChange}
                  className="rounded-lg border-2 border-[#c6f36b] bg-[#c6f36b] px-4 py-1.5 text-xs font-bold text-[#111c08] transition hover:bg-[#d9f99d]"
                >
                  Continuar
                </button>
                <button
                  type="button"
                  onClick={handleCancelWarSizeChange}
                  className="rounded-lg border-2 border-[#3b5573] bg-[#101c2d] px-4 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-400 hover:text-white"
                >
                  Salir
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
