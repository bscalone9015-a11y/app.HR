// Download nella pagina pubblicata su claude.ai: passa dalla finestra di salvataggio della piattaforma
interface Downloads {
  save(req: { filename: string; data: Blob }): Promise<unknown>;
}
interface ClaudeRuntime {
  use(name: 'downloads'): Promise<Downloads | null>;
}

const downloads = (window as unknown as { claude?: ClaudeRuntime }).claude?.use('downloads').catch(() => null) ?? Promise.resolve(null);

export const downloadBlob = async (filename: string, blob: Blob): Promise<void> => {
  const d = await downloads;
  if (!d) throw new Error('Download non disponibile in questa vista');
  try {
    await d.save({ filename, data: blob });
  } catch (err) {
    const code = (err as { code?: string }).code;
    throw new Error(code === 'declined' ? 'Salvataggio annullato' : 'Download non riuscito');
  }
};
