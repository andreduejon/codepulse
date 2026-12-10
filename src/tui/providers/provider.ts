import { createSignal } from "solid-js";
import type { ProviderRegistration, ProviderRegistry, ProviderView } from "../../core/provider-model";
import type { ProviderSet } from "../../core/provider-set";

export function createProviderRegistry(set: ProviderSet): ProviderRegistry {
  const entries: ProviderRegistration[] = [];
  const [version, setVersion] = createSignal(0);
  const [dashboardEnabled, setDashboardEnabled] = createSignal(true);

  const getEnabledViews = (): ProviderView[] => {
    const registered = new Set(entries.map(p => p.id));
    return set
      .views()
      .filter(view => (view === "dashboard" && dashboardEnabled()) || view === "git" || registered.has(view));
  };

  return {
    set,
    register(p) {
      if (!entries.find(r => r.id === p.id)) {
        entries.push(p);
        setVersion(v => v + 1);
      }
    },
    unregister(id) {
      const idx = entries.findIndex(r => r.id === id);
      if (idx !== -1) {
        entries.splice(idx, 1);
        setVersion(v => v + 1);
      }
    },
    getVersion: () => version(),
    getEnabledViews,
    setDashboardEnabled,
    nextView(current) {
      const views = getEnabledViews();
      if (views.length <= 1) return "git";
      const idx = views.indexOf(current);
      return views[(idx + 1) % views.length];
    },
    previousView(current) {
      const views = getEnabledViews();
      if (views.length <= 1) return "git";
      const idx = views.indexOf(current);
      return views[idx <= 0 ? views.length - 1 : idx - 1];
    },
    get: id => entries.find(p => p.id === id),
  };
}
