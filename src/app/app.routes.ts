import { Routes, UrlSegment } from '@angular/router';
import { LAST_COUNTRY_KEY, isCountryId } from './core/energy';

function lastCountry(): string {
  try {
    const saved = localStorage.getItem(LAST_COUNTRY_KEY);
    return isCountryId(saved) ? saved : 'de';
  } catch {
    return 'de';
  }
}

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: () => lastCountry() },
  {
    path: ':country',
    canMatch: [(_route: unknown, segments: UrlSegment[]) => isCountryId(segments[0]?.path)],
    loadComponent: () => import('./dashboard/dashboard-page').then((m) => m.DashboardPage),
  },
  { path: '**', loadComponent: () => import('./not-found-page').then((m) => m.NotFoundPage) },
];
