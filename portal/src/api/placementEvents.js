export const PLACEMENT_DATA_CHANGED = 'placement-data-changed';

const refresh = () => window.dispatchEvent(new Event(PLACEMENT_DATA_CHANGED));
export const notifyPlacementDataChanged = () => {
  refresh();
  try {
    localStorage.setItem(PLACEMENT_DATA_CHANGED, String(Date.now()));
  } catch {
    // Local refresh still works when browser storage is disabled.
  }
};

window.addEventListener('storage', event => {
  if (event.key === PLACEMENT_DATA_CHANGED) refresh();
});
