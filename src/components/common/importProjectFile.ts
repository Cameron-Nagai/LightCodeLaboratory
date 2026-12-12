import { useAppStore } from '../../store/useAppStore';

export async function importFile(file: File | undefined) {
  if (!file) return;
  try {
    const text = await file.text();
    const { importProjectJson } = useAppStore.getState();
    let result = importProjectJson(text);
    if (result.confirmation) {
      if (!window.confirm(result.confirmation)) return;
      result = importProjectJson(text, true);
    }
    if (!result.success) window.alert(`Import failed: ${result.error}`);
  } catch (error) {
    window.alert(`Import failed: ${String(error)}`);
  }
}
