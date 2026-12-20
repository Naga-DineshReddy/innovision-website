import { supabase, isSupabaseConfigured } from '../lib/supabase';
import type { Event } from '../types';
import { mockEvents } from '../data/mockData';

// --------------- Helpers ---------------

export const RETIRED_BUG_HUNT_EVENT_ID = '3e886f07-b451-4e99-a073-1dca31eb3a28';

/** Identify retired BUG HUNT event records whose external registration workflow is permanently disabled. */
export function isRetiredEvent(
  eventOrId?: Pick<Event, 'id' | 'slug' | 'title' | 'name'> | Partial<Event> | string | null
): boolean {
  if (!eventOrId) return false;
  if (typeof eventOrId === 'string') {
    const normalized = eventOrId.trim().toLowerCase();
    return normalized === RETIRED_BUG_HUNT_EVENT_ID || normalized.startsWith('bug-hunt');
  }
  const id = (eventOrId.id || '').trim().toLowerCase();
  const slug = (eventOrId.slug || '').trim().toLowerCase();
  const title = (eventOrId.title || eventOrId.name || '').trim();
  return (
    id === RETIRED_BUG_HUNT_EVENT_ID ||
    slug.startsWith('bug-hunt') ||
    /\bbug\s*hunt\b/i.test(title)
  );
}

/** Check if a date string (YYYY-MM-DD or ISO) is before today's local date. */
export function isEventDateInPast(dateStr?: string | null): boolean {
  if (!dateStr) return false;
  const cleanDate = dateStr.split('T')[0];
  if (!cleanDate) return false;

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const localToday = `${year}-${month}-${day}`;

  return cleanDate < localToday;
}

/** Determine the true status of an event, auto-completing events whose date has passed. */
export function getEffectiveEventStatus(
  status: Event['status'] | string | undefined,
  eventDate?: string | null
): Event['status'] {
  if (status === 'completed' || status === 'cancelled') {
    return status;
  }
  if (isEventDateInPast(eventDate)) {
    return 'completed';
  }
  return (status as Event['status']) || 'upcoming';
}

/** Map a Supabase DB row to the Event interface (adds compat aliases). */
function mapRow(row: Record<string, unknown>): Event {
  const rules = (row.rules as string[] | null) ?? [];
  const eventDate = row.event_date ? String(row.event_date).split('T')[0] : '';
  const regDeadline = row.registration_deadline ? String(row.registration_deadline).split('T')[0] : null;
  const rawStatus = (row.status as Event['status']) || 'upcoming';
  const retired = isRetiredEvent({
    id: row.id as string,
    slug: (row.slug as string) || '',
    title: (row.title as string) || '',
  });
  const effectiveStatus = retired ? 'completed' : getEffectiveEventStatus(rawStatus, eventDate);
  const isPast = retired || effectiveStatus === 'completed' || effectiveStatus === 'cancelled';

  return {
    id: row.id as string,
    title: (row.title as string) || '',
    slug: (row.slug as string) || '',
    description: (row.description as string) || '',
    shortDescription: (row.short_description as string) || '',
    bannerUrl: (row.banner_url as string) || '',
    category: (row.category as Event['category']) || 'hackathon',
    eventDate,
    startTime: (row.start_time as string) || '',
    endTime: (row.end_time as string) || '',
    venue: (row.venue as string) || '',
    eligibility: (row.eligibility as string) || '',
    rules,
    teamSizeMin: (row.team_size_min as number) ?? 1,
    teamSizeMax: (row.team_size_max as number) ?? 4,
    registrationDeadline: regDeadline,
    registrationEnabled: isPast ? false : ((row.registration_enabled as boolean) ?? true),
    status: effectiveStatus,
    createdAt: (row.created_at as string) || '',
    updatedAt: (row.updated_at as string) || '',

    // Compat aliases for Phase 1 components
    name: (row.title as string) || '',
    date: eventDate,
    time: row.start_time ? `${row.start_time}${row.end_time ? ` - ${row.end_time}` : ''}` : '',
    bannerImage: (row.banner_url as string) || '',
    maxTeamSize: (row.team_size_max as number) ?? 4,
    minTeamSize: (row.team_size_min as number) ?? 1,
  };
}

/** Generate a URL-safe slug from a title. */
function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// --------------- Public API ---------------

export async function getEvents(filters?: {
  status?: Event['status'];
  category?: Event['category'];
}): Promise<Event[]> {
  if (!isSupabaseConfigured) {
    let list = mockEvents.map(e => ({
      ...e,
      status: getEffectiveEventStatus(e.status, e.eventDate || e.date),
      registrationEnabled: isEventDateInPast(e.eventDate || e.date) ? false : e.registrationEnabled,
    }));
    if (filters?.status) list = list.filter(e => e.status === filters.status);
    if (filters?.category) list = list.filter(e => e.category === filters.category);
    return list;
  }

  try {
    let query = supabase.from('events').select('*').order('event_date', { ascending: false });
    // Note: Do not filter status at SQL level so that past-dated events are correctly auto-completed by mapRow
    if (filters?.category) query = query.eq('category', filters.category);

    const { data, error } = await query;
    if (error) {
      console.warn('Supabase getEvents query failed, falling back to mock data:', error.message);
      let list = mockEvents.map(e => ({
        ...e,
        status: getEffectiveEventStatus(e.status, e.eventDate || e.date),
        registrationEnabled: isEventDateInPast(e.eventDate || e.date) ? false : e.registrationEnabled,
      }));
      if (filters?.status) list = list.filter(e => e.status === filters.status);
      if (filters?.category) list = list.filter(e => e.category === filters.category);
      return list;
    }
    let mapped = (data ?? []).map(mapRow);
    if (filters?.status) {
      mapped = mapped.filter(e => e.status === filters.status);
    }
    return mapped;
  } catch (err) {
    console.warn('getEvents network error, falling back to mock data:', err);
    let list = mockEvents.map(e => ({
      ...e,
      status: getEffectiveEventStatus(e.status, e.eventDate || e.date),
      registrationEnabled: isEventDateInPast(e.eventDate || e.date) ? false : e.registrationEnabled,
    }));
    if (filters?.status) list = list.filter(e => e.status === filters.status);
    if (filters?.category) list = list.filter(e => e.category === filters.category);
    return list;
  }
}

export async function getEventById(id: string): Promise<Event | null> {
  if (!isSupabaseConfigured) {
    return mockEvents.find(e => e.id === id || e.slug === id) ?? mockEvents[0] ?? null;
  }

  try {
    const { data, error } = await supabase.from('events').select('*').eq('id', id).single();
    if (error) {
      return mockEvents.find(e => e.id === id || e.slug === id) ?? null;
    }
    return mapRow(data);
  } catch {
    return mockEvents.find(e => e.id === id || e.slug === id) ?? null;
  }
}

export async function getEventBySlug(slug: string): Promise<Event | null> {
  if (!isSupabaseConfigured) {
    return mockEvents.find(e => e.slug === slug) ?? null;
  }

  try {
    const { data, error } = await supabase.from('events').select('*').eq('slug', slug).single();
    if (error) {
      return mockEvents.find(e => e.slug === slug) ?? null;
    }
    return mapRow(data);
  } catch {
    return mockEvents.find(e => e.slug === slug) ?? null;
  }
}

export async function createEvent(
  eventData: Partial<Event> & { name?: string }
): Promise<Event> {
  const title = eventData.title || eventData.name || 'Untitled Event';
  const slug = slugify(title) + '-' + Date.now();
  const rawDate = eventData.eventDate || eventData.date || new Date().toISOString().split('T')[0];
  const eventDate = String(rawDate).split('T')[0];
  const startTime = eventData.startTime || eventData.time || '';
  const bannerUrl = eventData.bannerUrl || eventData.bannerImage || '';
  const minTeam = eventData.teamSizeMin ?? eventData.minTeamSize ?? 1;
  const maxTeam = eventData.teamSizeMax ?? eventData.maxTeamSize ?? 4;
  const deadline = eventData.registrationDeadline ? String(eventData.registrationDeadline).split('T')[0] : null;

  if (!isSupabaseConfigured) {
    const newEvent: Event = {
      id: 'e-' + Date.now(),
      title,
      slug,
      description: eventData.description ?? '',
      shortDescription: eventData.shortDescription ?? '',
      bannerUrl,
      category: eventData.category ?? 'hackathon',
      eventDate,
      startTime,
      endTime: eventData.endTime ?? '',
      venue: eventData.venue ?? '',
      eligibility: eventData.eligibility ?? '',
      rules: eventData.rules ?? [],
      teamSizeMin: minTeam,
      teamSizeMax: maxTeam,
      registrationDeadline: deadline,
      registrationEnabled: eventData.registrationEnabled ?? true,
      status: eventData.status ?? 'upcoming',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      name: title,
      date: eventDate,
      time: startTime,
      bannerImage: bannerUrl,
      minTeamSize: minTeam,
      maxTeamSize: maxTeam,
    };
    mockEvents.unshift(newEvent);
    return newEvent;
  }

  const { data, error } = await supabase
    .from('events')
    .insert({
      title,
      slug,
      description: eventData.description ?? '',
      short_description: eventData.shortDescription ?? '',
      banner_url: bannerUrl,
      category: eventData.category ?? 'hackathon',
      event_date: eventDate,
      start_time: startTime,
      end_time: eventData.endTime ?? '',
      venue: eventData.venue ?? '',
      eligibility: eventData.eligibility ?? '',
      rules: eventData.rules ?? [],
      team_size_min: minTeam,
      team_size_max: maxTeam,
      registration_deadline: deadline,
      registration_enabled: eventData.registrationEnabled ?? true,
      status: eventData.status ?? 'upcoming',
    })
    .select()
    .single();

  if (error) {
    // If Supabase insert fails, gracefully fallback
    console.error('Supabase createEvent error:', error.message);
    throw new Error(error.message);
  }
  return mapRow(data);
}

export async function updateEvent(
  id: string,
  eventData: Partial<Event> & { name?: string }
): Promise<Event> {
  const payload: Record<string, unknown> = {};

  if (eventData.title !== undefined || eventData.name !== undefined) {
    payload.title = eventData.title || eventData.name;
  }
  if (eventData.description !== undefined) payload.description = eventData.description;
  if (eventData.shortDescription !== undefined) payload.short_description = eventData.shortDescription;
  if (eventData.bannerUrl !== undefined || eventData.bannerImage !== undefined) {
    payload.banner_url = eventData.bannerUrl || eventData.bannerImage;
  }
  if (eventData.category !== undefined) payload.category = eventData.category;
  if (eventData.eventDate !== undefined || eventData.date !== undefined) {
    const d = eventData.eventDate || eventData.date;
    payload.event_date = d ? String(d).split('T')[0] : null;
  }
  if (eventData.startTime !== undefined || eventData.time !== undefined) {
    payload.start_time = eventData.startTime || eventData.time;
  }
  if (eventData.endTime !== undefined) payload.end_time = eventData.endTime;
  if (eventData.venue !== undefined) payload.venue = eventData.venue;
  if (eventData.eligibility !== undefined) payload.eligibility = eventData.eligibility;
  if (eventData.rules !== undefined) payload.rules = eventData.rules;
  if (eventData.teamSizeMin !== undefined || eventData.minTeamSize !== undefined) {
    payload.team_size_min = eventData.teamSizeMin ?? eventData.minTeamSize;
  }
  if (eventData.teamSizeMax !== undefined || eventData.maxTeamSize !== undefined) {
    payload.team_size_max = eventData.teamSizeMax ?? eventData.maxTeamSize;
  }
  if (eventData.registrationDeadline !== undefined) {
    const dl = eventData.registrationDeadline;
    payload.registration_deadline = dl ? String(dl).split('T')[0] : null;
  }
  if (eventData.registrationEnabled !== undefined) payload.registration_enabled = eventData.registrationEnabled;
  if (eventData.status !== undefined) payload.status = eventData.status;

  if (isRetiredEvent({ id, title: eventData.title || eventData.name, slug: eventData.slug })) {
    payload.status = 'completed';
    payload.registration_enabled = false;
  }

  if (!isSupabaseConfigured) {
    const idx = mockEvents.findIndex(e => e.id === id || e.slug === id);
    if (idx !== -1) {
      const updated: Event = {
        ...mockEvents[idx],
        ...eventData,
        title: (payload.title as string) ?? mockEvents[idx].title,
        name: (payload.title as string) ?? mockEvents[idx].name,
        date: (payload.event_date as string) ?? mockEvents[idx].date,
        eventDate: (payload.event_date as string) ?? mockEvents[idx].eventDate,
        bannerUrl: (payload.banner_url as string) ?? mockEvents[idx].bannerUrl,
        bannerImage: (payload.banner_url as string) ?? mockEvents[idx].bannerImage,
        startTime: (payload.start_time as string) ?? mockEvents[idx].startTime,
        time: (payload.start_time as string) ?? mockEvents[idx].time,
        teamSizeMin: (payload.team_size_min as number) ?? mockEvents[idx].teamSizeMin,
        minTeamSize: (payload.team_size_min as number) ?? mockEvents[idx].minTeamSize,
        teamSizeMax: (payload.team_size_max as number) ?? mockEvents[idx].teamSizeMax,
        maxTeamSize: (payload.team_size_max as number) ?? mockEvents[idx].maxTeamSize,
        updatedAt: new Date().toISOString(),
      };
      mockEvents[idx] = updated;
      return updated;
    }
  }

  const { data, error } = await supabase
    .from('events')
    .update(payload)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    // If updating Supabase fails because the event only exists in mock data
    const idx = mockEvents.findIndex(e => e.id === id || e.slug === id);
    if (idx !== -1) {
      const updated: Event = {
        ...mockEvents[idx],
        ...eventData,
        title: (payload.title as string) ?? mockEvents[idx].title,
        name: (payload.title as string) ?? mockEvents[idx].name,
        date: (payload.event_date as string) ?? mockEvents[idx].date,
        eventDate: (payload.event_date as string) ?? mockEvents[idx].eventDate,
        bannerUrl: (payload.banner_url as string) ?? mockEvents[idx].bannerUrl,
        bannerImage: (payload.banner_url as string) ?? mockEvents[idx].bannerImage,
        startTime: (payload.start_time as string) ?? mockEvents[idx].startTime,
        time: (payload.start_time as string) ?? mockEvents[idx].time,
        teamSizeMin: (payload.team_size_min as number) ?? mockEvents[idx].teamSizeMin,
        minTeamSize: (payload.team_size_min as number) ?? mockEvents[idx].minTeamSize,
        teamSizeMax: (payload.team_size_max as number) ?? mockEvents[idx].teamSizeMax,
        maxTeamSize: (payload.team_size_max as number) ?? mockEvents[idx].maxTeamSize,
        updatedAt: new Date().toISOString(),
      };
      mockEvents[idx] = updated;
      return updated;
    }
    throw new Error(error.message);
  }
  return mapRow(data);
}

export async function deleteEvent(id: string): Promise<void> {
  if (!isSupabaseConfigured) {
    const idx = mockEvents.findIndex(e => e.id === id || e.slug === id);
    if (idx !== -1) mockEvents.splice(idx, 1);
    return;
  }

  const { error } = await supabase.from('events').delete().eq('id', id);
  if (error) {
    const idx = mockEvents.findIndex(e => e.id === id || e.slug === id);
    if (idx !== -1) {
      mockEvents.splice(idx, 1);
      return;
    }
    throw new Error(error.message);
  }
}
