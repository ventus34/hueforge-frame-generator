import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, SetStateAction } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { MountingPlanner } from './components/MountingPlanner';
import type { Strip } from './components/MountingPlanner';
import { calculateFrameVolume, generateBowtieKeyGeometry } from './utils/geometry';
import type { FrameParams } from './utils/geometry';
import { BOWTIE_BORE_COLLISION, DEFAULT_PARAMS, NO_SAFE_HANGER_SEAM, NO_SAFE_SPLIT, SPLIT_CORNER_TOO_LONG } from './utils/params';
import { useFrameModel } from './utils/useFrameModel';
import { downloadSTL, exportBinarySTL } from './utils/stlExporter';
import { TRANSLATIONS } from './utils/translations';
import type { Lang } from './utils/translations';
import { getPartBedFit, PRINTER_PROFILES } from './utils/printerProfiles';
import type { FootprintFit } from './utils/printerProfiles';
import { downloadZip } from './utils/zipExporter';
import type { ZipEntry } from './utils/zipExporter';
import { loadProjectFromStorageResult, MAX_PROJECT_FILE_BYTES, parseProjectText, PROJECT_SCHEMA_VERSION, PROJECT_STORAGE_KEY, saveProjectToStorage } from './utils/projectPersistence';
import type { FrameProject, ProjectSaveResult, ProjectStrip, StoredProjectResult } from './utils/projectPersistence';
import { bowtieKeyQuantityForClosedFrame, createBowtieKeyManifestEntry } from './utils/assemblyManifest';

const ThreePreview = lazy(() => import('./components/ThreePreview').then((module) => ({ default: module.ThreePreview })));

const FILAMENT_COLORS = [
  { key: 'colorBlack' as const, hex: '#15161a' },
  { key: 'colorOrange' as const, hex: '#ff5100' },
  { key: 'colorWhite' as const, hex: '#f9f9fb' },
  { key: 'colorGold' as const, hex: '#d4af37' },
  { key: 'colorGray' as const, hex: '#7f8c8d' }
];

const UI_TEXT = {
  en: {
    projectTitle: 'Project', saveProject: 'Export project JSON', importProject: 'Import project JSON',
    downloadRecovery: 'Download preserved backup', downloadCurrentRecovery: 'Download current unreadable project',
    saved: 'Project saved on this device', backupKept: 'A copy of the unreadable previous project was kept.', recoveryNeedsDownload: 'The previous project could not be backed up. Download it before replacing the saved project.',
    storageConflict: 'The saved project changed in another tab. Export your edits from this tab or explicitly replace the saved project.',
    replaceSaved: 'Replace saved project', confirmReplace: 'Replace the project saved in this browser with the project in this tab?',
    imported: 'Project imported', exported: 'Project JSON downloaded', importFailed: 'Could not import project:',
    storageFailed: 'Browser storage is unavailable; download a project file to keep a copy.',
    fileTooLarge: `Project file must be at most ${MAX_PROJECT_FILE_BYTES.toLocaleString()} bytes.`,
    printer: 'Printer bed', custom: 'Custom bed', bedX: 'Bed X (mm)', bedY: 'Bed Y (mm)', loadingPreview: 'Loading 3D preview…',
    settings: 'Frame settings', preview: 'Preview', previewModes: 'Preview mode', generatingModel: 'Updating model…',
    fitUnavailable: 'Bed fit is unavailable until the model can be generated.', downloadParts: 'Download all parts (ZIP)',
    noBowtieSeam: 'The selected hanger side has no safe split seam between the bowtie corner joints. Increase that frame dimension, reduce hanger diameter or count, or choose a different joint.',
    bowtieBoreCollision: BOWTIE_BORE_COLLISION,
    splitCornerTooLong: SPLIT_CORNER_TOO_LONG,
    noSafeSplit: NO_SAFE_SPLIT,
    noSafeHangerSeam: NO_SAFE_HANGER_SEAM,
    fit: 'Bed fit', fittingParts: 'parts fit', allFit: 'All parts fit in the selected bed.',
    someDoNotFit: 'Some parts do not fit in the selected bed, even after a 90° rotation.',
    tooLarge: 'Does not fit',
    geometryFailed: 'Could not generate this model:', invalidParams: 'Fix the listed parameter errors before export.',
    downloadZip: 'Split frame and assembly manifest downloaded', downloadStl: 'STL downloaded',
    assemblyTitle: 'Assembly instructions',
    assemblySplit: 'Print all frame parts flat on the bed, then match the named joints and bond the segments. The manifest lists every part and its bed fit.',
    assemblyBowtie: (quantity: number) => `The ZIP contains one bowtie key STL template. Print ${quantity} copies, one for every frame joint, then fit a key into each matching joint.`,
    projectFile: 'framegen-project.json',
    bedGrid: 'The fit check uses each part’s axis-aligned XY footprint and allows a 90° turn. It does not account for skirts, brims, clips, or slicer margins.'
  },
  pl: {
    projectTitle: 'Projekt', saveProject: 'Eksportuj projekt JSON', importProject: 'Importuj projekt JSON',
    downloadRecovery: 'Pobierz zachowaną kopię', downloadCurrentRecovery: 'Pobierz bieżący nieczytelny projekt',
    saved: 'Projekt zapisany na tym urządzeniu', backupKept: 'Zachowano kopię nieczytelnego poprzedniego projektu.', recoveryNeedsDownload: 'Nie udało się skopiować poprzedniego projektu. Pobierz go przed zastąpieniem zapisanej wersji.',
    storageConflict: 'Zapisany projekt zmienił się w innej karcie. Wyeksportuj zmiany z tej karty albo świadomie zastąp zapisany projekt.',
    replaceSaved: 'Zastąp zapisany projekt', confirmReplace: 'Zastąpić projekt zapisany w tej przeglądarce projektem z bieżącej karty?',
    imported: 'Zaimportowano projekt', exported: 'Pobrano plik projektu JSON', importFailed: 'Nie udało się zaimportować projektu:',
    storageFailed: 'Pamięć przeglądarki jest niedostępna; pobierz plik projektu, aby zachować kopię.',
    fileTooLarge: `Plik projektu może mieć maksymalnie ${MAX_PROJECT_FILE_BYTES.toLocaleString()} bajtów.`,
    printer: 'Stół drukarki', custom: 'Własny stół', bedX: 'Stół X (mm)', bedY: 'Stół Y (mm)', loadingPreview: 'Ładowanie podglądu 3D…',
    settings: 'Ustawienia ramki', preview: 'Podgląd', previewModes: 'Tryb podglądu', generatingModel: 'Aktualizowanie modelu…',
    fitUnavailable: 'Dopasowanie do stołu będzie dostępne po wygenerowaniu modelu.', downloadParts: 'Pobierz wszystkie części (ZIP)',
    noBowtieSeam: 'Po tej stronie ramki nie ma bezpiecznego miejsca podziału między narożnymi złączami motylkowymi. Zwiększ jej wymiar, zmniejsz średnicę lub liczbę otworów albo wybierz inne złącze.',
    bowtieBoreCollision: 'Otwór montażowy nachodzi na gniazdo klucza motylkowego w narożniku. Zmniejsz średnicę lub liczbę otworów, wydłuż ten bok albo wybierz inne złącze.',
    splitCornerTooLong: 'Narożniki przekraczają maksymalną długość części. Zwiększ limit albo zmniejsz grubość obramowania lub szerokość podparcia.',
    noSafeSplit: 'Nie można podzielić boków w ramach limitu długości części. Zwiększ limit albo zmniejsz grubość obramowania lub szerokość podparcia.',
    noSafeHangerSeam: 'Brakuje miejsca na podział poza otworami montażowymi. Zwiększ limit długości części albo zmień ustawienia otworów.',
    fit: 'Mieści się na stole', fittingParts: 'części pasuje', allFit: 'Wszystkie części mieszczą się na wybranym stole.',
    someDoNotFit: 'Niektóre części nie mieszczą się na wybranym stole nawet po obrocie o 90°.',
    tooLarge: 'Nie mieści się',
    geometryFailed: 'Nie udało się wygenerować modelu:', invalidParams: 'Popraw wymienione parametry przed eksportem.',
    downloadZip: 'Pobrano części ramki i manifest montażu', downloadStl: 'Pobrano STL',
    assemblyTitle: 'Instrukcja montażu',
    assemblySplit: 'Wydrukuj części płasko na stole, dopasuj nazwane połączenia i sklej segmenty. Manifest zawiera listę części i informację o dopasowaniu do stołu.',
    assemblyBowtie: (quantity: number) => `ZIP zawiera wzór STL klucza motylkowego. Wydrukuj ${quantity} kopii, po jednej na każde połączenie, a następnie osadź klucze w dopasowanych złączach.`,
    projectFile: 'framegen-project.json',
    bedGrid: 'Kontrola porównuje prostokątny obrys XY każdej części i dopuszcza obrót o 90°. Nie uwzględnia brimów, skirtów, klipsów ani marginesów slicera.'
  }
} as const;

function makeDefaultProject(): FrameProject {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    params: DEFAULT_PARAMS,
    strips: [],
    materialColor: FILAMENT_COLORS[0].hex,
    lang: 'en',
    showGrid: true,
    activeTab: '3d',
    printer: { profileId: 'bambu-256', name: '256 × 256 mm', bedX: 256, bedY: 256 }
  };
}

function readInitialProject(): StoredProjectResult {
  const fallback = makeDefaultProject();
  try {
    return loadProjectFromStorageResult(window.localStorage, fallback);
  } catch {
    return { project: fallback, storedText: undefined, recoveryEncountered: false, recoverySaved: false, recoveryRaw: null, recoveryBackup: null };
  }
}

function downloadText(text: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFilePart(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'part';
}

function App() {
  const [initialLoad] = useState<StoredProjectResult>(readInitialProject);
  const [project, setProject] = useState<FrameProject>(() => initialLoad.project);
  const [saveResult, setSaveResult] = useState<ProjectSaveResult | null>(() => {
    if (initialLoad.storedText === undefined) return { kind: 'unavailable' };
    if (initialLoad.recoveryEncountered && !initialLoad.recoverySaved) return { kind: 'recovery-blocked' };
    return null;
  });
  const storedText = useRef(initialLoad.storedText);
  const lastSavedProject = useRef(initialLoad.project);
  const [projectStatus, setProjectStatus] = useState('');
  const [projectStatusIsError, setProjectStatusIsError] = useState(false);
  const [activeStripId, setActiveStripId] = useState<string | null>(null);
  const [bedXDraft, setBedXDraft] = useState<string | null>(null);
  const [bedYDraft, setBedYDraft] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const tab3dRef = useRef<HTMLButtonElement>(null);
  const tab2dRef = useRef<HTMLButtonElement>(null);
  const { params, materialColor, showGrid, activeTab, lang } = project;
  const t = TRANSLATIONS[lang];
  const ui = UI_TEXT[lang];
  const storageError = saveResult?.kind === 'conflict' ? ui.storageConflict
    : saveResult?.kind === 'recovery-blocked' ? ui.recoveryNeedsDownload
      : saveResult?.kind === 'unavailable' ? ui.storageFailed : '';
  const statusText = (projectStatusIsError && projectStatus) || storageError || projectStatus
    || (saveResult?.kind === 'saved' ? ui.saved : initialLoad.recoverySaved ? ui.backupKept : '');
  const statusIsError = Boolean(storageError) || projectStatusIsError;

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const persistProject = useCallback((replacement?: { expectedText: string | null | undefined }) => {
    if (!replacement && lastSavedProject.current === project) return;
    try {
      const result = saveProjectToStorage(
        window.localStorage,
        project,
        replacement ? replacement.expectedText : storedText.current,
        replacement ? null : initialLoad.recoveryRaw
      );
      if (result.kind === 'saved') {
        storedText.current = result.text;
        lastSavedProject.current = project;
      }
      setSaveResult(result);
    } catch {
      setSaveResult({ kind: 'unavailable' });
    }
  }, [initialLoad.recoveryRaw, project]);

  useLayoutEffect(() => {
    if (lastSavedProject.current === project) return;
    let active = true;
    let requested = false;
    let write: (() => void) | null = null;
    let release: (() => void) | undefined;
    const prepareWrite = () => {
      if (!active) return;
      write = () => {
        write = null;
        persistProject();
        release?.();
      };
      if (requested) {
        write();
      } else if (navigator.locks) {
        return new Promise<void>((resolve) => { release = resolve; });
      }
    };
    // Acquire the lock before the debounce expires so pagehide can flush synchronously.
    if (navigator.locks) {
      void navigator.locks.request(PROJECT_STORAGE_KEY, prepareWrite).catch(() => {
        if (active) setSaveResult({ kind: 'unavailable' });
      });
    } else {
      prepareWrite();
    }
    const flush = () => {
      requested = true;
      write?.();
    };
    const timeout = window.setTimeout(flush, 250);
    const flushWhenHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => {
      active = false;
      release?.();
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushWhenHidden);
    };
  }, [persistProject, project]);

  const completed = useFrameModel(params);
  const model = completed?.params === params ? completed.model : null;
  const preview = completed?.model;
  const canExport = model?.kind === 'frame' || model?.kind === 'split';
  const localizeModelError = (error: string) => {
    if (error === BOWTIE_BORE_COLLISION) return ui.bowtieBoreCollision;
    if (error === SPLIT_CORNER_TOO_LONG) return ui.splitCornerTooLong;
    if (error === NO_SAFE_SPLIT) return ui.noSafeSplit;
    if (error === NO_SAFE_HANGER_SEAM) return ui.noSafeHangerSeam;
    if (error.startsWith('The selected hanger side has no safe split seam')) return ui.noBowtieSeam;
    return error;
  };

  const bedSize = useMemo(() => ({ x: project.printer.bedX, y: project.printer.bedY }), [project.printer.bedX, project.printer.bedY]);
  const bedFits = useMemo(() => {
    try {
      const rows = model?.kind === 'split'
        ? model.parts.map((part) => ({ name: part.name, fit: getPartBedFit(part.positions, bedSize) }))
        : model?.kind === 'frame'
          ? [{ name: params.shape === 'hex' ? 'Hex frame' : 'Frame', fit: getPartBedFit(model.geometry.positions, bedSize) }]
          : [];
      return { rows, error: null as string | null };
    } catch (error) {
      return { rows: [] as Array<{ name: string; fit: FootprintFit }>, error: error instanceof Error ? error.message : 'Invalid geometry bounds.' };
    }
  }, [bedSize, model, params.shape]);

  const changeProject = (updater: SetStateAction<FrameProject>) => {
    setProjectStatus('');
    setProjectStatusIsError(false);
    setProject(updater);
  };
  const setParams = (newParams: FrameParams) => changeProject((current) => ({ ...current, params: newParams }));
  const setShowGrid = (value: boolean) => changeProject((current) => ({ ...current, showGrid: value }));
  const setLang = (value: Lang) => changeProject((current) => ({ ...current, lang: value }));
  const setStrips = (value: SetStateAction<Strip[]>) => {
    changeProject((current) => ({
      ...current,
      strips: (typeof value === 'function' ? value(current.strips) : value) as ProjectStrip[]
    }));
  };
  const setActiveTab = (value: '3d' | '2d') => changeProject((current) => ({ ...current, activeTab: value }));

  const handleTabKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: '3d' | '2d';
    if (event.key === 'Home') next = '3d';
    else if (event.key === 'End') next = '2d';
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = activeTab === '3d' ? '2d' : '3d';
    else return;
    event.preventDefault();
    (next === '3d' ? tab3dRef : tab2dRef).current?.focus();
    if (next !== activeTab) setActiveTab(next);
  };

  const reportError = (message: string) => {
    setProjectStatus(message);
    setProjectStatusIsError(true);
  };

  const handleDownload = () => {
    if (!canExport) return;
    try {
      if (model.kind === 'split') {
        const parts = model.parts;
        if (!parts.length) throw new Error('No printable parts were generated.');
        const entries: ZipEntry[] = [];
        const manifestParts: Array<Record<string, unknown>> = [];
        for (const [index, part] of parts.entries()) {
          const file = `parts/${String(index + 1).padStart(2, '0')}_${safeFilePart(part.name)}.stl`;
          const stl = exportBinarySTL(part.positions, part.normals);
          const fit = getPartBedFit(part.positions, bedSize);
          entries.push({ name: file, data: new Uint8Array(stl) });
          manifestParts.push({
            name: part.name,
            file,
            footprintMm: { x: Number(fit.width.toFixed(2)), y: Number(fit.length.toFixed(2)) },
            fitsSelectedBed: fit.fits,
            bedOrientation: fit.orientation
          });
        }
        const isBowtie = params.jointType === 'bowtie' && params.shape !== 'hex';
        const bowtieQuantity = isBowtie ? bowtieKeyQuantityForClosedFrame(parts.length) : 0;
        if (isBowtie) {
          const key = generateBowtieKeyGeometry(params);
          entries.push({ name: 'parts/bowtie_key.stl', data: new Uint8Array(exportBinarySTL(key.positions, key.normals)) });
          const fit = getPartBedFit(key.positions, bedSize);
          manifestParts.push(createBowtieKeyManifestEntry(parts.length, 'parts/bowtie_key.stl', fit));
        }
        const manifest = {
          format: 'HueForge Frame Generator printable assembly manifest',
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          frame: {
            shape: params.shape,
            outerMm: params.shape === 'hex'
              ? { x: Number((2 * (params.wPic + 2 * params.clearance + 2 * params.tBorder) / Math.sqrt(3)).toFixed(2)), y: Number((params.wPic + 2 * params.clearance + 2 * params.tBorder).toFixed(2)), z: params.height }
              : { x: Number((params.wPic + 2 * params.clearance + 2 * params.tBorder).toFixed(2)), y: Number((params.lPic + 2 * params.clearance + 2 * params.tBorder).toFixed(2)), z: params.height }
          },
          printer: { name: project.printer.name, bedMm: bedSize, fitCheck: 'axis-aligned XY footprint; 90 degree in-plane rotation allowed' },
          assembly: {
            jointType: params.jointType,
            ...(isBowtie ? { bowtieKeysRequired: bowtieQuantity } : {}),
            instructions: ui.assemblySplit,
            ...(isBowtie ? { additionalInstructions: ui.assemblyBowtie(bowtieQuantity) } : {})
          },
          parts: manifestParts
        };
        const readme = `${ui.assemblyTitle}\n\n${ui.assemblySplit}${isBowtie ? `\n\n${ui.assemblyBowtie(bowtieQuantity)}` : ''}\n\n${ui.bedGrid}\n`;
        entries.push({ name: 'assembly.txt', data: readme }, { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
        const prefix = lang === 'en' ? 'frame-parts' : 'czesci-ramki';
        downloadZip(entries, `${prefix}_${params.shape}_${params.wPic}mm.zip`);
        setProjectStatus(ui.downloadZip);
        setProjectStatusIsError(false);
      } else {
        const shapeStr = params.shape === 'hex' ? 'hex' : 'rect';
        const prefix = lang === 'en' ? 'frame' : 'ramka';
        const filename = `${prefix}_${shapeStr}_${params.wPic}x${params.shape === 'hex' ? params.wPic : params.lPic}mm_h${params.height}_b${params.tBorder}.stl`;
        downloadSTL(model.geometry.positions, model.geometry.normals, filename);
        setProjectStatus(ui.downloadStl);
        setProjectStatusIsError(false);
      }
    } catch (error) {
      reportError(`${ui.geometryFailed} ${error instanceof Error ? error.message : 'Unknown export error.'}`);
    }
  };

  const exportProject = () => {
    try {
      downloadText(JSON.stringify(project, null, 2), ui.projectFile, 'application/json');
      setProjectStatus(ui.exported);
      setProjectStatusIsError(false);
    } catch (error) {
      reportError(error instanceof Error ? error.message : 'Project export failed.');
    }
  };

  const exportRecoveryBackup = (raw: string, filename: string, label: string) => {
    downloadText(raw, filename, 'application/json');
    setProjectStatus(label);
    setProjectStatusIsError(false);
  };

  const replaceSavedProject = () => {
    if (!window.confirm(ui.confirmReplace)) return;
    setProjectStatus('');
    setProjectStatusIsError(false);
    const expectedText = saveResult?.kind === 'conflict' ? saveResult.text : storedText.current;
    const write = () => persistProject({ expectedText });
    if (navigator.locks) {
      void navigator.locks.request(PROJECT_STORAGE_KEY, write).catch(() => setSaveResult({ kind: 'unavailable' }));
    } else {
      write();
    }
  };

  const importProject = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error(ui.fileTooLarge);
      const imported = parseProjectText(await file.text());
      setBedXDraft(null);
      setBedYDraft(null);
      setActiveStripId(null);
      changeProject(imported);
      setProjectStatus(ui.imported);
      setProjectStatusIsError(false);
    } catch (error) {
      reportError(`${ui.importFailed} ${error instanceof Error ? error.message : 'Unknown import error.'}`);
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const selectPrinter = (profileId: string) => {
    const selected = PRINTER_PROFILES.find((profile) => profile.id === profileId);
    if (!selected) return;
    setBedXDraft(null);
    setBedYDraft(null);
    changeProject((current) => ({
      ...current,
      printer: profileId === 'custom'
        ? { ...current.printer, profileId: 'custom', name: ui.custom }
        : { profileId: selected.id, name: selected.name, bedX: selected.bed.x, bedY: selected.bed.y }
    }));
  };

  const setBedDimension = (key: 'bedX' | 'bedY', raw: string) => {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value) || value < 50 || value > 2000) {
      if (key === 'bedX') setBedXDraft(raw);
      else setBedYDraft(raw);
      return;
    }
    changeProject((current) => ({
      ...current,
      printer: { ...current.printer, profileId: 'custom', name: ui.custom, [key]: value }
    }));
    if (key === 'bedX') setBedXDraft(null);
    else setBedYDraft(null);
  };

  const resetBedDraft = (key: 'bedX' | 'bedY') => {
    if (key === 'bedX') setBedXDraft(null);
    else setBedYDraft(null);
  };

  const wPocket = params.wPic + 2 * params.clearance;
  const lPocket = params.shape === 'hex' ? wPocket : (params.lPic + 2 * params.clearance);
  const wOut = wPocket + 2 * params.tBorder;
  const lOut = params.shape === 'hex' ? wOut : (lPocket + 2 * params.tBorder);
  const volumeMm3 = useMemo(() => {
    if (!canExport) return 0;
    try {
      const value = calculateFrameVolume(params);
      return Number.isFinite(value) && value >= 0 ? value : 0;
    } catch {
      return 0;
    }
  }, [params, canExport]);
  const volumeCm3 = volumeMm3 / 1000;
  const massGrams = volumeCm3 * 1.24;
  const fitCount = bedFits.rows.filter((row) => row.fit.fits).length;
  const isCustomPrinter = project.printer.profileId === 'custom' || !PRINTER_PROFILES.some((profile) => profile.id === project.printer.profileId);

  return (
    <div className="app-container">
      <header className="header app-header glass-panel">
        <div className="app-brand">
          <span className="logo-icon" aria-hidden="true">🖼️</span>
          <h1>{t.title}</h1>
        </div>
        <div className="language-options">
          <button type="button" aria-pressed={lang === 'pl'} onClick={() => setLang('pl')}>PL</button>
          <button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
        </div>
        <nav className="frame-navigation" aria-label={t.title}>
          <a href="#frame-preview">{ui.preview}</a>
          <a href="#frame-settings">{ui.settings}</a>
        </nav>
      </header>

      <div className="viewport-container">
        <div className="preview-actions" id="frame-preview" tabIndex={-1}>
          <div className="app-tabs" role="tablist" aria-label={ui.previewModes}>
            <button
              ref={tab3dRef}
              type="button"
              id="frame-tab-3d"
              role="tab"
              aria-selected={activeTab === '3d'}
              aria-controls="frame-panel-3d"
              tabIndex={activeTab === '3d' ? 0 : -1}
              onClick={() => setActiveTab('3d')}
              onKeyDown={handleTabKeys}
            >{t.tab3d}</button>
            <button
              ref={tab2dRef}
              type="button"
              id="frame-tab-2d"
              role="tab"
              aria-selected={activeTab === '2d'}
              aria-controls="frame-panel-2d"
              tabIndex={activeTab === '2d' ? 0 : -1}
              onClick={() => setActiveTab('2d')}
              onKeyDown={handleTabKeys}
            >{t.tab2d}</button>
          </div>
          <button type="button" className="download-btn" onClick={handleDownload} disabled={!canExport}>
            {params.splitEnabled ? ui.downloadParts : t.downloadStl}
          </button>
        </div>

        <div className="model-progress" role="status">{!model && ui.generatingModel}</div>
        {model?.kind === 'invalid' && <div className="export-errors" role="alert">
          <strong>{ui.invalidParams}</strong>
          <ul>{model.errors.map((error) => <li key={error}>{localizeModelError(error)}</li>)}</ul>
        </div>}
        {model?.kind === 'error' && <div className="export-errors" role="alert">
          {ui.geometryFailed} {localizeModelError(model.message)}
        </div>}

        <div
          className="viewport-content"
          id={`frame-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`frame-tab-${activeTab}`}
          tabIndex={0}
        >
          {activeTab === '3d' ? <>
            <div className="toolbar">
              <div className="toolbar-panel glass-panel">
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginRight: '0.4rem' }}>{t.colorLabel}</span>
                {FILAMENT_COLORS.map((col) => <button key={col.hex} className={`color-option ${materialColor.toLowerCase() === col.hex.toLowerCase() ? 'active' : ''}`} style={{ backgroundColor: col.hex }} title={t[col.key]} aria-label={t[col.key]} onClick={() => changeProject((current) => ({ ...current, materialColor: col.hex }))} />)}
                <div style={{ display: 'flex', alignItems: 'center', marginLeft: '0.25rem', borderLeft: '1px solid rgba(255,255,255,0.1)', paddingLeft: '0.5rem' }}>
                  <input type="color" value={materialColor} onChange={(event) => changeProject((current) => ({ ...current, materialColor: event.target.value }))} title={t.customColorTitle} aria-label={t.customColorTitle} style={{ width: '24px', height: '24px', border: '2px solid rgba(255, 255, 255, 0.2)', borderRadius: '50%', cursor: 'pointer', background: 'none', padding: 0, outline: 'none', boxSizing: 'border-box' }} />
                </div>
              </div>
            </div>

            <div className="print-tip" style={{ position: 'absolute', top: '1.25rem', left: '1.25rem', zIndex: 10, pointerEvents: 'none', maxWidth: '380px' }}>
              <div className="info-banner glass-panel">
                <span className="info-banner-icon">💡</span>
                <div>
                  <p style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.15rem', color: 'var(--text-main)' }}>{t.tipTitle}</p>
                  <p style={{ color: 'var(--text-muted)' }}>{t.tipDesc}</p>
                </div>
              </div>
            </div>

            <Suspense fallback={<div className="preview-loading" role="status">{ui.loadingPreview}</div>}>
              {preview?.kind === 'frame' || preview?.kind === 'split' ? <ThreePreview
                params={completed?.params ?? params}
                materialColor={materialColor}
                showGrid={showGrid}
                visualizeTape={true}
                strips={project.strips}
                geometry={preview.kind === 'frame' ? preview.geometry : undefined}
                splitParts={preview.kind === 'split' ? preview.parts : null}
                bedSize={bedSize}
                lang={lang}
              /> : null}
            </Suspense>
          </> : <MountingPlanner
            params={params}
            lang={lang}
            bedSize={bedSize}
            strips={project.strips}
            setStrips={setStrips}
            activeStripId={activeStripId}
            setActiveStripId={setActiveStripId}
          />}

          <div className="hud-dimensions" style={{ zIndex: 10 }}>
            <div className="hud-line"><span className="hud-label">{t.hudOuterSize}:</span><span className="hud-val">{params.shape === 'hex' ? `${(2 * wOut / Math.sqrt(3)).toFixed(1)} × ${wOut.toFixed(1)} mm (X × Y; ${t.hudHexBokBok})` : `${wOut.toFixed(1)} × ${lOut.toFixed(1)} mm`}</span></div>
            <div className="hud-line"><span className="hud-label">{t.hudHeight}:</span><span className="hud-val">{params.height.toFixed(1)} mm</span></div>
            <div className="hud-line"><span className="hud-label">{t.hudVolume}:</span><span className="hud-val">{canExport ? `${volumeCm3.toFixed(1)} cm³` : '—'}</span></div>
            <div className="hud-line" style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '0.25rem', marginTop: '0.25rem' }}><span className="hud-label">{t.hudWeight}:</span><span className="hud-val" style={{ color: 'var(--color-primary-hover)' }}>{canExport ? `${massGrams.toFixed(1)} g` : '—'}</span></div>
          </div>
        </div>
        <div
          id={`frame-panel-${activeTab === '3d' ? '2d' : '3d'}`}
          role="tabpanel"
          aria-labelledby={`frame-tab-${activeTab === '3d' ? '2d' : '3d'}`}
          hidden
        />

        <div className="project-toolbar glass-panel">
          <strong>{ui.projectTitle}</strong>
          <button className="preset-btn" onClick={exportProject}>{ui.saveProject}</button>
          <button className="preset-btn" onClick={() => importInputRef.current?.click()}>{ui.importProject}</button>
          {initialLoad.recoveryBackup !== null && <button className="preset-btn" onClick={() => exportRecoveryBackup(initialLoad.recoveryBackup!, 'framegen-recovery.json', ui.downloadRecovery)}>{ui.downloadRecovery}</button>}
          {initialLoad.recoveryRaw !== null && !initialLoad.recoverySaved && <button className="preset-btn" onClick={() => exportRecoveryBackup(initialLoad.recoveryRaw!, 'framegen-recovery-current.json', ui.downloadCurrentRecovery)}>{ui.downloadCurrentRecovery}</button>}
          {(saveResult?.kind === 'conflict' || saveResult?.kind === 'recovery-blocked') && (
            <button type="button" className="preset-btn" onClick={replaceSavedProject}>{ui.replaceSaved}</button>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            aria-label={ui.importProject}
            onChange={(event) => void importProject(event.target.files?.[0])}
            hidden
          />
          <span className={`project-status${statusIsError ? ' is-error' : ''}`} role="status" aria-live="polite">{statusText}</span>
        </div>

        <section className="printer-settings glass-panel" aria-label={ui.printer}>
          <label>
            <span>{ui.printer}</span>
            <select value={isCustomPrinter ? 'custom' : project.printer.profileId} onChange={(event) => selectPrinter(event.target.value)}>
              {PRINTER_PROFILES.map((profile) => <option key={profile.id} value={profile.id}>{profile.id === 'custom' ? ui.custom : profile.name}</option>)}
            </select>
          </label>
          {isCustomPrinter && <>
            <label><span>{ui.bedX}</span><input type="number" min="50" max="2000" step="1" value={bedXDraft ?? String(project.printer.bedX)} onChange={(event) => setBedDimension('bedX', event.target.value)} onBlur={() => resetBedDraft('bedX')} /></label>
            <label><span>{ui.bedY}</span><input type="number" min="50" max="2000" step="1" value={bedYDraft ?? String(project.printer.bedY)} onChange={(event) => setBedDimension('bedY', event.target.value)} onBlur={() => resetBedDraft('bedY')} /></label>
          </>}
          <div className="printer-fit" aria-live="polite">
            {bedFits.rows.length > 0
              ? <strong>{ui.fit}: {fitCount}/{bedFits.rows.length} {ui.fittingParts}</strong>
              : model && !bedFits.error && <span>{ui.fitUnavailable}</span>}
            {bedFits.rows.length > 0 && <span>{fitCount === bedFits.rows.length ? ui.allFit : ui.someDoNotFit}</span>}
            {bedFits.rows.some((row) => !row.fit.fits) && (
              <ul>{bedFits.rows.filter((row) => !row.fit.fits).map((row) => <li key={row.name}>{row.name}: {ui.tooLarge} ({row.fit.width.toFixed(1)} × {row.fit.length.toFixed(1)} mm)</li>)}</ul>
            )}
            {bedFits.error && <span className="is-error">{bedFits.error}</span>}
            <small>{ui.bedGrid}</small>
          </div>
        </section>

      </div>
      <ControlPanel
        params={params}
        onChange={setParams}
        showGrid={showGrid}
        setShowGrid={setShowGrid}
        lang={lang}
        splitParts={model?.kind === 'split' ? model.parts : []}
      />
    </div>
  );
}

export default App;
