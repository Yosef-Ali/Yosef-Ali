import localforage from 'localforage';
import { v4 as uuidv4 } from 'uuid';

export interface SavedDocument {
  id: string;
  name: string;
  createdAt: number;
  images: string[];
  pageResults: Record<number, string>;
}

export interface DocumentSummary {
  id: string;
  name: string;
  createdAt: number;
  pageCount: number;
}

const DOCS_STORE = localforage.createInstance({
  name: 'AmharicOCR',
  storeName: 'documents'
});

export const saveDocument = async (name: string, images: string[], pageResults: Record<number, string>): Promise<string> => {
  const id = uuidv4();
  const doc: SavedDocument = {
    id,
    name,
    createdAt: Date.now(),
    images,
    pageResults
  };
  await DOCS_STORE.setItem(id, doc);
  return id;
};

export const getDocumentSummaries = async (): Promise<DocumentSummary[]> => {
  const summaries: DocumentSummary[] = [];
  await DOCS_STORE.iterate((value: SavedDocument, key: string) => {
    summaries.push({
      id: value.id,
      name: value.name,
      createdAt: value.createdAt,
      pageCount: Object.keys(value.pageResults).length
    });
  });
  return summaries.sort((a, b) => b.createdAt - a.createdAt);
};

export const loadDocument = async (id: string): Promise<SavedDocument | null> => {
  return await DOCS_STORE.getItem<SavedDocument>(id);
};

export const deleteDocument = async (id: string): Promise<void> => {
  await DOCS_STORE.removeItem(id);
};
