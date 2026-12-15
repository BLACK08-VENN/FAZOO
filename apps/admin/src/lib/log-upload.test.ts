import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { browserSupabase } from '@fazoo/database/browser';
import { logStorageProvider, removeLogPhotos, uploadLogPhoto } from './log-upload';

type BrowserClient = ReturnType<typeof browserSupabase>;

const FILE = new Blob(['photo-bytes'], { type: 'image/jpeg' });

function fakeClient(upload?: { error?: unknown } | Promise<{ error?: unknown }>) {
  const uploadMock = vi.fn(() =>
    upload instanceof Promise ? upload : Promise.resolve(upload ?? { error: null }),
  );
  const removeMock = vi.fn(() => Promise.resolve({ error: null }));
  const client = { storage: { from: () => ({ upload: uploadMock, remove: removeMock }) } };
  return { client: client as unknown as BrowserClient, uploadMock, removeMock };
}

const ARGS = {
  bucket: 'daily-log-photos' as const,
  path: 'org/user/request-selfie.jpg',
  file: FILE,
  contentType: 'image/jpeg',
};

afterEach(() => {
  delete process.env.NEXT_PUBLIC_STORAGE_PROVIDER;
  vi.unstubAllGlobals();
});

describe('logStorageProvider', () => {
  it('is Supabase unless Backblaze is explicitly configured', () => {
    expect(logStorageProvider()).toBe('supabase');
    process.env.NEXT_PUBLIC_STORAGE_PROVIDER = 'backblaze';
    expect(logStorageProvider()).toBe('backblaze');
  });
});

describe('uploadLogPhoto with Supabase storage', () => {
  it('uploads straight from the browser to the requested path', async () => {
    const { client, uploadMock } = fakeClient();
    await uploadLogPhoto({ client, ...ARGS });
    expect(uploadMock).toHaveBeenCalledWith(ARGS.path, FILE, {
      contentType: 'image/jpeg',
      upsert: false,
    });
  });

  it('rethrows the provider’s error so it can be explained', async () => {
    const providerError = {
      message: 'Service restricted: exceed_storage_size_quota',
      statusCode: '402',
    };
    const { client } = fakeClient({ error: providerError });
    await expect(uploadLogPhoto({ client, ...ARGS })).rejects.toBe(providerError);
  });

  it('accepts “already exists” as the photo sent by an earlier try of the same attempt', async () => {
    const { client } = fakeClient({
      error: { message: 'The resource already exists', statusCode: '409' },
    });
    await expect(uploadLogPhoto({ client, ...ARGS })).resolves.toBeUndefined();
  });
});

describe('uploadLogPhoto with Backblaze storage', () => {
  function stubFetch(...responses: Array<{ ok: boolean; status: number; body: unknown }>) {
    const mock = vi.fn(async (_url: string, _init?: RequestInit) => {
      const next = responses.shift();
      if (!next) throw new Error('unexpected fetch');
      return { ok: next.ok, status: next.status, json: async () => next.body } as Response;
    });
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  beforeEach(() => {
    process.env.NEXT_PUBLIC_STORAGE_PROVIDER = 'backblaze';
  });

  it('asks the site for an upload address, then sends the photo to it', async () => {
    const fetchMock = stubFetch(
      {
        ok: true,
        status: 200,
        body: {
          url: 'https://s3.example.net/fazoo/photo',
          method: 'PUT',
          headers: { host: 's3.example.net' },
        },
      },
      { ok: true, status: 200, body: {} },
    );
    const { client, uploadMock } = fakeClient();

    await uploadLogPhoto({ client, ...ARGS });

    expect(uploadMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(requestUrl).toBe('/api/storage/upload-url');
    expect(JSON.parse(String(requestInit.body))).toEqual({
      bucket: 'daily-log-photos',
      path: ARGS.path,
      contentType: 'image/jpeg',
      sizeBytes: FILE.size,
      upsert: false,
    });

    const [uploadUrl, uploadInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(uploadUrl).toBe('https://s3.example.net/fazoo/photo');
    expect(uploadInit.method).toBe('PUT');
    expect(uploadInit.headers).toEqual({
      host: 's3.example.net',
      'content-type': 'image/jpeg',
    });
    expect(uploadInit.body).toBe(FILE);
  });

  it('reports the site’s refusal with its status, such as rate limiting', async () => {
    stubFetch({
      ok: false,
      status: 429,
      body: { error: 'Upload temporarily unavailable. Try again later.' },
    });
    const { client } = fakeClient();
    const failure = await uploadLogPhoto({ client, ...ARGS }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({
      status: 429,
      message: 'Upload temporarily unavailable. Try again later.',
    });
  });

  it('reports a failed transfer with its status', async () => {
    stubFetch(
      {
        ok: true,
        status: 200,
        body: { url: 'https://s3.example.net/fazoo/photo', method: 'PUT', headers: {} },
      },
      { ok: false, status: 503, body: {} },
    );
    const { client } = fakeClient();
    await expect(uploadLogPhoto({ client, ...ARGS })).rejects.toMatchObject({ status: 503 });
  });

  it('accepts a conflict on the transfer as the photo sent by an earlier try', async () => {
    stubFetch(
      {
        ok: true,
        status: 200,
        body: { url: 'https://s3.example.net/fazoo/photo', method: 'PUT', headers: {} },
      },
      { ok: false, status: 409, body: {} },
    );
    const { client } = fakeClient();
    await expect(uploadLogPhoto({ client, ...ARGS })).resolves.toBeUndefined();
  });
});

describe('removeLogPhotos', () => {
  it('removes uploaded photos from Supabase storage', async () => {
    const { client, removeMock } = fakeClient();
    await removeLogPhotos(client, 'daily-log-photos', ['a.jpg', 'b.jpg']);
    expect(removeMock).toHaveBeenCalledWith(['a.jpg', 'b.jpg']);
  });

  it('does nothing when there is nothing to remove', async () => {
    const { client, removeMock } = fakeClient();
    await removeLogPhotos(client, 'daily-log-photos', []);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('leaves Backblaze alone, since it has no browser-side delete', async () => {
    process.env.NEXT_PUBLIC_STORAGE_PROVIDER = 'backblaze';
    const { client, removeMock } = fakeClient();
    await removeLogPhotos(client, 'daily-log-photos', ['a.jpg']);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('never lets a failed cleanup hide the real problem', async () => {
    const { client, removeMock } = fakeClient();
    removeMock.mockImplementationOnce(() => Promise.reject(new Error('Failed to fetch')));
    await expect(
      removeLogPhotos(client, 'daily-log-photos', ['a.jpg']),
    ).resolves.toBeUndefined();
  });
});
