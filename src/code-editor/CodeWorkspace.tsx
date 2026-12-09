import React, { useMemo, useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FolderTree,
  Play,
  Plus,
  Save,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { ProjectFile, RuntimeDiagnostic } from '../types/game';

interface CodeWorkspaceProps {
  files: ProjectFile[];
  diagnostics: RuntimeDiagnostic[];
  consoleLogs: string[];
  assetLoadSummary: string[];
  onSaveFiles: (nextFiles: ProjectFile[]) => void;
  onRunDiagnostics: () => Promise<void>;
  onRepairError: (errorMessage: string, filePath?: string) => Promise<void>;
}

type BottomTab = 'code' | 'console' | 'diagnostics' | 'assets' | 'build';

export const CodeWorkspace: React.FC<CodeWorkspaceProps> = ({
  files,
  diagnostics,
  consoleLogs,
  assetLoadSummary,
  onSaveFiles,
  onRunDiagnostics,
  onRepairError,
}) => {
  const [activeTab, setActiveTab] = useState<BottomTab>('code');
  const [activePath, setActivePath] = useState<string>(files[0]?.path || 'src/main.ts');
  const [searchQuery, setSearchQuery] = useState('');
  const [monacoFailed, setMonacoFailed] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [addingFile, setAddingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  const handleCreateFile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFileName.trim().replace(/^\/+/, '');
    if (!cleaned || files.some((f) => f.path === cleaned)) return;
    const ext = cleaned.split('.').pop()?.toLowerCase();
    const language: ProjectFile['language'] =
      ext === 'json'
        ? 'json'
        : ext === 'html'
        ? 'html'
        : ext === 'css'
        ? 'css'
        : ext === 'md'
        ? 'markdown'
        : ext === 'js'
        ? 'javascript'
        : 'typescript';
    const initialContent =
      language === 'json'
        ? '{\n  \n}\n'
        : language === 'typescript'
        ? `// ${cleaned}\nexport {};\n`
        : '';
    const next = [...files, { path: cleaned, language, content: initialContent }];
    onSaveFiles(next);
    setActivePath(cleaned);
    setNewFileName('');
    setAddingFile(false);
  };

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) => f.path.toLowerCase().includes(q) || f.content.toLowerCase().includes(q)
    );
  }, [files, searchQuery]);

  const currentFile = files.find((f) => f.path === activePath) || files[0];

  const handleCodeChange = (newValue: string | undefined) => {
    if (newValue === undefined || !currentFile) return;
    const next = files.map((f) =>
      f.path === currentFile.path ? { ...f, content: newValue } : f
    );
    onSaveFiles(next);
  };

  const errorDiagnostics = diagnostics.filter((d) => d.level === 'error');
  const warningDiagnostics = diagnostics.filter((d) => d.level === 'warning');

  const handleAutoRepair = async (msg: string, path?: string) => {
    setRepairing(true);
    try {
      await onRepairError(msg, path);
    } finally {
      setRepairing(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#070b14] border-t border-slate-800/90">
      {/* Tab Strip */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0a101d] border-b border-slate-800/90 overflow-x-auto">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'code', label: 'Code Editor', icon: FileCode2 },
              { id: 'console', label: `Console (${consoleLogs.length})`, icon: Terminal },
              {
                id: 'diagnostics',
                label: `Diagnostics (${errorDiagnostics.length + warningDiagnostics.length})`,
                icon: AlertTriangle,
              },
              { id: 'assets', label: 'Asset Status', icon: FolderTree },
              { id: 'build', label: 'Build Output', icon: CheckCircle2 },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  activeTab === tab.id
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void onRunDiagnostics()}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 whitespace-nowrap"
          >
            <Play className="w-3 h-3 text-sky-400" />
            <span>Run Checks</span>
          </button>
          <button
            type="button"
            onClick={() => onSaveFiles(files)}
            className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white text-xs flex items-center gap-1 whitespace-nowrap"
          >
            <Save className="w-3 h-3" />
            <span>Save & Sync</span>
          </button>
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 flex">
        {activeTab === 'code' && (
          <>
            {/* File Explorer */}
            <div className="w-48 sm:w-56 shrink-0 border-r border-slate-800/80 bg-[#080d18] flex flex-col">
              <div className="p-2 border-b border-slate-800/80 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter files..."
                      className="w-full pl-7 pr-2 py-1 rounded bg-[#0c1324] border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <button
                    type="button"
                    title="Add new file"
                    onClick={() => setAddingFile((v) => !v)}
                    className="p-1.5 rounded bg-slate-800 hover:bg-violet-600 text-slate-200 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {addingFile && (
                  <form onSubmit={handleCreateFile} className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="src/systems/custom.ts"
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-[#060911] border border-violet-500/60 text-[11px] font-mono text-white"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-medium"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>
              <div className="flex-1 overflow-y-auto py-1">
                {filteredFiles.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setActivePath(file.path)}
                    className={`w-full text-left px-3 py-1.5 text-xs font-mono truncate transition-colors ${
                      currentFile?.path === file.path
                        ? 'bg-sky-600/20 text-sky-300'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                    }`}
                  >
                    {file.path}
                  </button>
                ))}
              </div>
            </div>

            {/* Monaco Editor with Resilient Fallback */}
            <div className="flex-1 min-w-0 relative bg-[#070b14]">
              {currentFile && !monacoFailed ? (
                <Editor
                  height="100%"
                  theme="vs-dark"
                  language={currentFile.language}
                  path={currentFile.path}
                  value={currentFile.content}
                  onChange={handleCodeChange}
                  loading={
                    <div className="p-4 text-xs text-slate-400 font-mono">
                      Loading Monaco syntax editor...
                    </div>
                  }
                  onMount={(_editor) => {
                    // Editor ready
                  }}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 12,
                    fontFamily: 'JetBrains Mono, monospace',
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 2,
                  }}
                />
              ) : (
                <div className="h-full flex flex-col">
                  <div className="px-3 py-1 bg-slate-900 text-[11px] text-slate-400 flex items-center justify-between">
                    <span>{currentFile?.path}</span>
                    {!monacoFailed && (
                      <button
                        type="button"
                        onClick={() => setMonacoFailed(true)}
                        className="text-sky-400 hover:underline"
                      >
                        Plain Editor
                      </button>
                    )}
                  </div>
                  <textarea
                    value={currentFile?.content || ''}
                    onChange={(e) => handleCodeChange(e.target.value)}
                    spellCheck={false}
                    className="flex-1 w-full p-3 bg-[#070b14] text-slate-200 font-mono text-xs resize-none focus:outline-none"
                  />
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'console' && (
          <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-1.5">
            {consoleLogs.length === 0 ? (
              <p className="text-slate-500">Runtime console output will appear here.</p>
            ) : (
              consoleLogs.map((line, i) => (
                <div key={i} className="text-slate-300 border-b border-slate-800/40 pb-1">
                  {line}
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'diagnostics' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {diagnostics.map((diag) => (
              <div
                key={diag.id}
                className="flex items-start justify-between gap-3 rounded-lg bg-[#0b1120] border border-slate-800 px-3 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-semibold ${
                        diag.level === 'error'
                          ? 'text-rose-400'
                          : diag.level === 'warning'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {diag.level.toUpperCase()}
                    </span>
                    <span className="font-mono text-slate-400">{diag.source}</span>
                  </div>
                  <p className="text-slate-200">{diag.message}</p>
                </div>
                {diag.level !== 'info' && (
                  <button
                    type="button"
                    disabled={repairing}
                    onClick={() => void handleAutoRepair(diag.message, diag.source)}
                    className="shrink-0 px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs flex items-center gap-1"
                  >
                    <Wrench className="w-3 h-3" />
                    <span>{repairing ? 'Repairing...' : 'AI Repair'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'assets' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5 text-xs font-mono">
            {assetLoadSummary.map((row, idx) => (
              <div key={idx} className="text-slate-300 border-b border-slate-800/50 pb-1">
                {row}
              </div>
            ))}
          </div>
        )}

        {activeTab === 'build' && (
          <div className="flex-1 overflow-y-auto p-3 font-mono text-xs text-slate-300 space-y-1.5">
            <div>Engine Target: {files.find((f) => f.path === 'src/gameConfig.json') ? 'Modular TypeScript + WebGL/Canvas' : 'Standard'}</div>
            <div>Source Files Bundled: {files.length}</div>
            <div>Static Validation: {errorDiagnostics.length === 0 ? 'Ready for ZIP / HTML Export' : `${errorDiagnostics.length} error(s) detected`}</div>
          </div>
        )}
      </div>
    </div>
  );
};
