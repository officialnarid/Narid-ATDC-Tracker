import { apiFetchJson } from '../config/api';
import { getAuthHeaders } from './auditService';
import type {
  DprListFilters,
  DprRecord,
  DprSavePayload,
  DprShiftBreakConfig,
} from '../types/dpr';

interface DprListResponse {
  success: boolean;
  totalCount: number;
  records: DprRecord[];
  durationMs?: number;
}

interface DprSingleResponse {
  success: boolean;
  record: DprRecord;
}

interface DprDeleteResponse {
  success: boolean;
  deletedId: string;
}

interface DprBreakConfigResponse {
  success: boolean;
  breakConfig: DprShiftBreakConfig;
}

function buildDprQueryString(filters?: DprListFilters): string {
  if (!filters) return '';
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set('search', filters.search.trim());
  if (filters.date?.trim()) params.set('date', filters.date.trim());
  if (filters.fromDate?.trim()) params.set('fromDate', filters.fromDate.trim());
  if (filters.toDate?.trim()) params.set('toDate', filters.toDate.trim());
  if (filters.productionLine && filters.productionLine !== 'all') {
    params.set('productionLine', filters.productionLine);
  }
  if (filters.shiftId && filters.shiftId !== 'all') {
    params.set('shiftId', filters.shiftId);
  }
  if (filters.limit && Number.isFinite(filters.limit)) {
    params.set('limit', String(filters.limit));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function listDprRecords(filters?: DprListFilters): Promise<{
  records: DprRecord[];
  totalCount: number;
}> {
  const headers = await getAuthHeaders();
  const qs = buildDprQueryString(filters);
  const data = await apiFetchJson<DprListResponse>(
    `/api/dpr${qs}`,
    {
      method: 'GET',
      headers,
    },
    'Failed to load Production Reports.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 15000,
    }
  );
  return {
    records: Array.isArray(data.records) ? data.records : [],
    totalCount: typeof data.totalCount === 'number' ? data.totalCount : 0,
  };
}

export async function getDprRecordById(id: string): Promise<DprRecord> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprSingleResponse>(
    `/api/dpr/${encodeURIComponent(id)}`,
    {
      method: 'GET',
      headers,
    },
    'Failed to load Production Report details.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 15000,
    }
  );
  return data.record;
}

export async function createDprRecord(payload: DprSavePayload): Promise<DprRecord> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprSingleResponse>(
    '/api/dpr',
    {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    'Failed to save Production Report.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 20000,
    }
  );
  return data.record;
}

export async function updateDprRecord(id: string, payload: DprSavePayload): Promise<DprRecord> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprSingleResponse>(
    `/api/dpr/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    'Failed to update Production Report.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 20000,
    }
  );
  return data.record;
}

export async function deleteDprRecord(id: string): Promise<string> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprDeleteResponse>(
    `/api/dpr/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers,
    },
    'Failed to delete Production Report.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 15000,
    }
  );
  return data.deletedId;
}

export async function getDprBreakConfig(): Promise<DprShiftBreakConfig> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprBreakConfigResponse>(
    '/api/dpr/break-config',
    {
      method: 'GET',
      headers,
    },
    'Failed to load DPR shift break configuration.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 15000,
    }
  );
  return data.breakConfig;
}

export async function saveDprBreakConfig(
  config: DprShiftBreakConfig
): Promise<DprShiftBreakConfig> {
  const headers = await getAuthHeaders();
  const data = await apiFetchJson<DprBreakConfigResponse>(
    '/api/dpr/break-config',
    {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(config),
    },
    'Failed to save DPR shift break configuration.',
    {
      preferSameOriginInPreview: true,
      timeoutMs: 15000,
    }
  );
  return data.breakConfig;
}
