import * as React from 'react';

import { Box, Button, Card, Chip, CircularProgress, Divider, Input, LinearProgress, Sheet, Typography } from '@mui/joy';


const WORKER_BASE = 'https://llm.castiario.app';
const STORAGE_KEY = 'castiario.llm.controlKey';
const POLL_MS = 3000;

type Upstream = { id: string; backend: string; url: string; expiresAt: number | null };

type Job = {
  alias: string;
  stage: string;
  detail: string;
  pct: number | null;
  updatedAt: number;
  startedAt: number;
};

type ModelInfo = {
  alias: string;
  display_name: string;
  base_model: string;
  role: string;
  size_gb: number | null;
  quant: string | null;
  context: number;
  fit: Record<string, boolean | string>;
  tool_calls: string;
  vision: boolean;
  license: string;
  notes: string;
  available: number;
  upstreams: Upstream[];
  stoppedUntil: number | null;
  job: Job | null;
};

type ControlStatus = {
  ok: boolean;
  maxLoadHours: number;
  dispatchConfigured: boolean;
  modal: { month: string; secondsUsed: number; budgetSeconds: number; reserveSeconds: number; exhausted: boolean };
  models: ModelInfo[];
};

type ChatConfig = { ok: boolean; serviceId: string; label: string; baseUrl: string; apiKey: string; loaded: string[] };


const STAGE_LABEL: Record<string, string> = {
  queued: 'En cola (GitHub Actions)',
  boot: 'Arrancando sesión Kaggle',
  downloading_model: 'Descargando modelo',
  preparing_runtime: 'Preparando llama.cpp',
  loading_model: 'Cargando en GPU',
  tunnel: 'Abriendo túnel público',
  registering: 'Registrando en el router',
  ready: 'Listo',
  stopping: 'Apagando',
  error: 'Error',
};

const ACTIVE_STAGES = new Set(['queued', 'boot', 'downloading_model', 'preparing_runtime', 'loading_model', 'tunnel', 'registering']);


async function apiFetch<T>(path: string, key: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${WORKER_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg = data?.error?.message || data?.error || data?.detail || text || `HTTP ${res.status}`;
    const err: any = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    throw err;
  }
  return data as T;
}


/**
 * Writes the OpenAI-compatible service + primaryChat assignment into big-AGI's persisted models store
 * (localStorage 'app-models'), so that the chat boots with the router configured and the model selected.
 */
function configureDiscoveryInBrowser(cfg: ChatConfig, alias: string): void {
  const LS_KEY = 'app-models';
  let doc: any = null;
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (raw) doc = JSON.parse(raw);
  } catch { /* ignore */ }
  if (!doc || typeof doc !== 'object') doc = { state: {}, version: 5 };
  if (!doc.state || typeof doc.state !== 'object') doc.state = {};
  const st = doc.state;
  if (!Array.isArray(st.sources)) st.sources = [];
  if (!Array.isArray(st.llms)) st.llms = [];
  if (!Array.isArray(st.changelog)) st.changelog = [];
  if (!st.modelAssignments || typeof st.modelAssignments !== 'object') st.modelAssignments = {};

  const service = {
    id: cfg.serviceId,
    label: cfg.label,
    vId: 'openai',
    setup: {
      oaiKey: cfg.apiKey,
      oaiOrg: '',
      oaiHost: cfg.baseUrl,
      csf: true,
    },
  };
  const idx = st.sources.findIndex((s: any) => s?.id === cfg.serviceId);
  if (idx >= 0) st.sources[idx] = { ...st.sources[idx], ...service, setup: service.setup };
  else st.sources.push(service);
  if (!st.confServiceId) st.confServiceId = cfg.serviceId;

  // pin the primary chat model -> DLLM id format: `${serviceId}-${modelId}`
  st.modelAssignments.primaryChat = {
    mct: 'model-parametric',
    domainId: 'primaryChat',
    modelId: `${cfg.serviceId}-${alias}`,
  };
  // drop defsV stamp so big-AGI refreshes this service's model list on boot (/v1/models)
  delete (st.sources[idx >= 0 ? idx : st.sources.length - 1] as any).defsV;

  if (typeof doc.version !== 'number') doc.version = 5;
  window.localStorage.setItem(LS_KEY, JSON.stringify(doc));
}


export function AppModelos() {

  const [keyInput, setKeyInput] = React.useState('');
  const [key, setKey] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ControlStatus | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [maxHours, setMaxHours] = React.useState<number>(1);
  const [pendingLoad, setPendingLoad] = React.useState<string | null>(null);
  const [redirecting, setRedirecting] = React.useState<string | null>(null);
  const [nowTick, setNowTick] = React.useState<number>(Date.now());

  // ticking clock for elapsed labels
  React.useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // load saved key on mount
  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setKey(saved);
        setKeyInput(saved);
      }
    } catch { /* ignore */ }
  }, []);

  const refresh = React.useCallback(async (k: string | null) => {
    if (!k) return;
    setLoading(true);
    try {
      const st = await apiFetch<ControlStatus>('/control/status', k);
      setStatus(st);
      setError(null);
    } catch (e: any) {
      setError(e?.status === 401 ? 'Control key inválida (401)' : `Error consultando estado: ${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  // polling
  React.useEffect(() => {
    if (!key) return;
    refresh(key);
    const id = window.setInterval(() => refresh(key), POLL_MS);
    return () => window.clearInterval(id);
  }, [key, refresh]);

  // auto-redirect when the pending model becomes available
  React.useEffect(() => {
    if (!pendingLoad || !status || !key) return;
    const m = status.models.find((x) => x.alias === pendingLoad);
    if (!m) return;
    if (m.job?.stage === 'error' && m.available === 0) {
      setError(`Fallo la carga de ${pendingLoad}: ${m.job.detail}`);
      setPendingLoad(null);
      return;
    }
    if (m.available > 0 && !redirecting) {
      setRedirecting(pendingLoad);
      setPendingLoad(null);
      setNotice(`✅ ${m.display_name} cargado. Abriendo el chat con ${pendingLoad}…`);
      (async () => {
        try {
          const cfg = await apiFetch<ChatConfig>('/control/chat-config', key);
          configureDiscoveryInBrowser(cfg, pendingLoad);
        } catch (e: any) {
          setError(`No pude configurar Discovery automáticamente: ${e?.message || e}. Configúralo a mano en Models → endpoint ${WORKER_BASE}/v1`);
          setRedirecting(null);
          return;
        }
        window.setTimeout(() => {
          window.location.href = '/';
        }, 1200);
      })();
    }
  }, [pendingLoad, status, key, redirecting]);

  const onSaveKey = () => {
    const k = keyInput.trim();
    try {
      window.localStorage.setItem(STORAGE_KEY, k);
    } catch { /* ignore */ }
    setKey(k || null);
    setNotice(null);
    setError(null);
  };

  const onStart = async (alias: string, displayName: string) => {
    if (!key) return;
    setBusy(alias);
    setNotice(`⏳ ${displayName}: disparando carga (GitHub Actions → Kaggle)…`);
    setError(null);
    try {
      const r = await apiFetch<any>('/control/start', key, {
        method: 'POST',
        body: JSON.stringify({ alias, max_hours: maxHours }),
      });
      if (r.already) {
        setNotice(`${displayName} ya está cargado. Puedes abrir el chat.`);
        setPendingLoad(null);
        await refresh(key);
      } else {
        setNotice(`⏳ ${displayName}: en cola · descargando ${'~'}modelo en Kaggle (hasta ${r.max_hours} h). El progreso aparece aquí.`);
        setPendingLoad(alias);
        await refresh(key);
      }
    } catch (e: any) {
      setError(`No se pudo cargar ${displayName}: ${e?.message || e}`);
      setNotice(null);
    } finally {
      setBusy(null);
    }
  };

  const onStop = async (alias: string, displayName: string) => {
    if (!key) return;
    setBusy(alias);
    setPendingLoad(null);
    setNotice(null);
    setError(null);
    try {
      await apiFetch('/control/stop', key, { method: 'POST', body: JSON.stringify({ alias }) });
      setNotice(`⏹ ${displayName}: apagado solicitado (la sesión Kaggle se detiene en ≤1 min).`);
      await refresh(key);
    } catch (e: any) {
      setError(`No se pudo apagar ${displayName}: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  const openChatWith = async (alias: string, displayName: string) => {
    if (!key) return;
    try {
      const cfg = await apiFetch<ChatConfig>('/control/chat-config', key);
      configureDiscoveryInBrowser(cfg, alias);
      setNotice(`Abriendo el chat con ${displayName}…`);
      window.setTimeout(() => { window.location.href = '/'; }, 600);
    } catch (e: any) {
      setError(`No pude preparar Discovery: ${e?.message || e}`);
    }
  };

  const models = status?.models || [];
  const loadedCount = models.filter((m) => m.available > 0).length;
  const loadingCount = models.filter((m) => m.job && ACTIVE_STAGES.has(m.job.stage)).length;

  return (
    <Box sx={{ maxWidth: 1180, mx: 'auto', px: 2, py: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
        <Typography level="h3">Modelos LLM · llm-router</Typography>
        <Chip size="sm" variant="outlined" color="neutral">Discovery Big-AGI</Chip>
        <Box sx={{ flex: 1 }} />
        <Button component="a" href="/" size="sm" variant="outlined">← Volver a Discovery</Button>
      </Box>

      <Sheet variant="soft" sx={{ p: 2, borderRadius: 'md', mb: 2 }}>
        <Typography level="body-sm" sx={{ mb: 1 }}>
          Control key del router (se guarda en este navegador, localStorage). Endpoint API:
          <code> {WORKER_BASE}/v1</code>
        </Typography>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <Input
            type="password"
            size="sm"
            placeholder="CONTROL_KEY"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            sx={{ minWidth: 320, flex: 1 }}
          />
          <Button size="sm" onClick={onSaveKey}>Guardar y refrescar</Button>
          <Button size="sm" variant="outlined" onClick={() => refresh(key)} disabled={!key || loading}>
            {loading ? <CircularProgress size="sm" /> : 'Refrescar'}
          </Button>
        </Box>
        {status && (
          <Typography level="body-xs" sx={{ mt: 1.5 }} textColor="text.tertiary">
            Cargados: <b>{loadedCount}</b>{loadingCount > 0 && <> · cargando: <b>{loadingCount}</b></>} · Kaggle free tier: 30 h/semana, máx 2 sesiones GPU a la vez (T4×2) ·
            Modal: {fmtHours(status.modal.secondsUsed)} usadas de {fmtHours(status.modal.budgetSeconds)} (
            {status.modal.exhausted ? 'agotado' : 'disponible'}) · horas por carga:
            <Input
              type="number"
              size="sm"
              value={maxHours}
              onChange={(e) => setMaxHours(Math.max(0.25, Math.min(6, Number(e.target.value) || 1)))}
              slotProps={{ input: { min: 0.25, max: 6, step: 0.25 } }}
              sx={{ width: 80, mx: 0.75, display: 'inline-flex' }}
            />
            {!status.dispatchConfigured && (
              <Typography component="span" level="body-xs" color="danger"> · ⚠️ dispatch de GitHub no configurado</Typography>
            )}
            {redirecting && (
              <Typography level="body-sm" color="primary" sx={{ mt: 1 }}>
                Abriendo el chat con <b>{redirecting}</b>…
              </Typography>
            )}
          </Typography>
        )}
        {notice && <Typography level="body-sm" color="primary" sx={{ mt: 1 }}>{notice}</Typography>}
        {error && <Typography level="body-sm" color="danger" sx={{ mt: 1 }}>{error}</Typography>}
      </Sheet>

      {!key && (
        <Typography level="body-md" sx={{ mt: 3 }}>
          Pega tu CONTROL_KEY y pulsa «Guardar y refrescar» para ver y cargar los modelos.
        </Typography>
      )}

      {key && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 2 }}>
          {models.map((m) => {
            const isLoaded = m.available > 0;
            const isStopped = !!m.stoppedUntil && m.stoppedUntil > Date.now();
            const job = m.job;
            const isJobActive = !!job && ACTIVE_STAGES.has(job.stage) && !isLoaded;
            const isBusy = busy === m.alias;
            const elapsed = job ? Math.max(0, Math.round((nowTick - (job.startedAt || job.updatedAt)) / 1000)) : 0;
            const stageLabel = job ? (STAGE_LABEL[job.stage] || job.stage) : '';
            return (
              <Card key={m.alias} variant="outlined" sx={{ p: 2 }}>
                <Box sx={{ display: 'flex', alignItems: 'start', gap: 1 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography level="title-md">{m.display_name}</Typography>
                    <Typography level="body-xs" sx={{ fontFamily: 'monospace' }}>model: {m.alias}</Typography>
                  </Box>
                  <Chip
                    size="sm"
                    variant="solid"
                    color={isLoaded ? 'success' : isJobActive ? 'primary' : isStopped ? 'warning' : 'neutral'}
                  >
                    {isLoaded ? `Cargado (${m.available})` : isJobActive ? (job?.stage === 'error' ? 'Error' : 'Cargando…') : isStopped ? 'Detenido' : 'Apagado'}
                  </Chip>
                </Box>

                <Typography level="body-sm" textColor="text.secondary">{m.base_model}</Typography>

                {isJobActive && job && (
                  <Sheet variant="outlined" sx={{ p: 1.25, borderRadius: 'sm' }}>
                    <Typography level="body-sm" fontWeight="lg">
                      {stageLabel}{job.pct !== null && job.pct !== undefined ? ` · ${Math.round(job.pct)}%` : ''}
                    </Typography>
                    <LinearProgress
                      determinate={job.pct !== null && job.pct !== undefined}
                      value={job.pct ?? undefined}
                      sx={{ my: 1 }}
                    />
                    <Typography level="body-xs" textColor="text.tertiary">
                      {job.detail || '—'} · {elapsed}s
                    </Typography>
                  </Sheet>
                )}

                {job && job.stage === 'error' && (
                  <Typography level="body-xs" color="danger">{job.detail || 'Error en la carga'}</Typography>
                )}

                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                  {m.size_gb && <Chip size="sm" variant="outlined">{m.size_gb} GB</Chip>}
                  <Chip size="sm" variant="outlined">ctx {m.context}</Chip>
                  {m.vision && <Chip size="sm" variant="outlined">visión</Chip>}
                  <Chip size="sm" variant="outlined">{m.license}</Chip>
                  <Chip size="sm" variant="outlined">tools: {m.tool_calls}</Chip>
                </Box>

                <Typography level="body-xs" textColor="text.tertiary">{m.notes}</Typography>

                {isLoaded && (
                  <>
                    <Divider />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                      {m.upstreams.map((u) => (
                        <Typography key={u.id} level="body-xs" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
                          [{u.backend}] {u.url}
                        </Typography>
                      ))}
                      <Typography level="body-xs" textColor="text.tertiary">
                        Quant: {m.quant || '—'} · rol: {m.role}
                      </Typography>
                    </Box>
                  </>
                )}

                <Box sx={{ display: 'flex', gap: 1, mt: 'auto', pt: 1, flexWrap: 'wrap' }}>
                  {isLoaded ? (
                    <Button
                      size="sm"
                      color="primary"
                      onClick={() => openChatWith(m.alias, m.display_name)}
                      disabled={isBusy}
                    >
                      Abrir chat con {m.alias} →
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      color="success"
                      disabled={isJobActive || isBusy || !key}
                      onClick={() => onStart(m.alias, m.display_name)}
                    >
                      {isJobActive || isBusy ? <CircularProgress size="sm" color="success" /> : 'Cargar'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    color="danger"
                    variant="outlined"
                    disabled={(!isLoaded && !isJobActive) || isBusy}
                    onClick={() => onStop(m.alias, m.display_name)}
                  >
                    Apagar
                  </Button>
                </Box>
              </Card>
            );
          })}
        </Box>
      )}
    </Box>
  );
}


function fmtHours(seconds: number): string {
  return `${(seconds / 3600).toFixed(1)} h`;
}
