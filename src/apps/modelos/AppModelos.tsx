import * as React from 'react';

import { Box, Button, Card, Chip, CircularProgress, Divider, Input, Sheet, Typography } from '@mui/joy';


const WORKER_BASE = 'https://llm.castiario.app';
const STORAGE_KEY = 'castiario.llm.controlKey';
const POLL_MS = 8000;

type Upstream = { id: string; backend: string; url: string; expiresAt: number | null };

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
};

type ControlStatus = {
  ok: boolean;
  maxLoadHours: number;
  dispatchConfigured: boolean;
  modal: { month: string; secondsUsed: number; budgetSeconds: number; reserveSeconds: number; exhausted: boolean };
  models: ModelInfo[];
};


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
    const msg = data?.error?.message || data?.error || data?.detail || data?.error_detail || text || `HTTP ${res.status}`;
    const err: any = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data as T;
}


function fmtHours(seconds: number): string {
  return `${(seconds / 3600).toFixed(1)} h`;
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

  // initial fetch + polling
  React.useEffect(() => {
    if (!key) return;
    refresh(key);
    const id = window.setInterval(() => refresh(key), POLL_MS);
    return () => window.clearInterval(id);
  }, [key, refresh]);

  const onSaveKey = () => {
    const k = keyInput.trim();
    try {
      window.localStorage.setItem(STORAGE_KEY, k);
    } catch { /* ignore */ }
    setKey(k || null);
    setNotice(null);
    setError(null);
  };

  const onStart = async (alias: string) => {
    if (!key) return;
    setBusy(alias);
    setNotice(null);
    setError(null);
    try {
      const r = await apiFetch<any>('/control/start', key, {
        method: 'POST',
        body: JSON.stringify({ alias, max_hours: maxHours }),
      });
      if (r.already) setNotice(`${alias} ya está cargado.`);
      else setNotice(`${alias}: encolado en GitHub Actions (hasta ${r.max_hours} h). Arranca en ~2-4 min.`);
      await refresh(key);
    } catch (e: any) {
      setError(`No se pudo cargar ${alias}: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  const onStop = async (alias: string) => {
    if (!key) return;
    setBusy(alias);
    setNotice(null);
    setError(null);
    try {
      await apiFetch('/control/stop', key, { method: 'POST', body: JSON.stringify({ alias }) });
      setNotice(`${alias}: apagado solicitado (la sesión Kaggle se detiene en ≤1 min).`);
      await refresh(key);
    } catch (e: any) {
      setError(`No se pudo apagar ${alias}: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  const models = status?.models || [];
  const loadedCount = models.filter((m) => m.available > 0).length;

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
            Cargados ahora: <b>{loadedCount}</b> · Kaggle free tier: 30 h/semana, máx 2 sesiones GPU a la vez (T4×2) ·
            Modal: {fmtHours(status.modal.secondsUsed)} usadas de {fmtHours(status.modal.budgetSeconds)} (
            {status.modal.exhausted ? 'presupuesto agotado' : 'disponible'}) · horas por carga:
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
          </Typography>
        )}
        {notice && <Typography level="body-sm" color="success" sx={{ mt: 1 }}>{notice}</Typography>}
        {error && <Typography level="body-sm" color="danger" sx={{ mt: 1 }}>{error}</Typography>}
      </Sheet>

      {!key && (
        <Typography level="body-md" sx={{ mt: 3 }}>
          Pega tu CONTROL_KEY y pulsa «Guardar y refrescar» para ver y cargar los modelos.
        </Typography>
      )}

      {key && (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 2 }}>
          {models.map((m) => {
            const isLoaded = m.available > 0;
            const isStopped = !!m.stoppedUntil && m.stoppedUntil > Date.now();
            const isBusy = busy === m.alias;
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
                    color={isLoaded ? 'success' : isStopped ? 'warning' : 'neutral'}
                  >
                    {isLoaded ? `Cargado (${m.available})` : isStopped ? 'Detenido por admin' : 'Apagado'}
                  </Chip>
                </Box>

                <Typography level="body-sm" textColor="text.secondary">{m.base_model}</Typography>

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

                <Box sx={{ display: 'flex', gap: 1, mt: 'auto', pt: 1 }}>
                  <Button
                    size="sm"
                    color="success"
                    disabled={isLoaded || isBusy || !key}
                    onClick={() => onStart(m.alias)}
                  >
                    {isBusy ? <CircularProgress size="sm" color="success" /> : 'Cargar'}
                  </Button>
                  <Button
                    size="sm"
                    color="danger"
                    variant="outlined"
                    disabled={!isLoaded || isBusy}
                    onClick={() => onStop(m.alias)}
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
