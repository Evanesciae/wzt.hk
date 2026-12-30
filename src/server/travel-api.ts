import type { TravelTrip } from './types';

// Only the route names survived in the previous extraction. These read-only
// projections are provisional until the production handlers can be compared.
export function tripSummary(trip: TravelTrip) {
  return {
    id: trip.id,
    title: trip.title,
    destination: trip.destination,
    status: trip.status,
    datesTbd: trip.datesTbd,
    startDate: trip.datesTbd ? undefined : trip.startDate,
    endDate: trip.datesTbd ? undefined : trip.endDate,
    summary: trip.summary,
    updatedAt: trip.updatedAt,
  };
}

export function tripItinerary(trip: TravelTrip) {
  return {
    ...tripSummary(trip),
    days: trip.days.map((day) => ({
      date: trip.datesTbd ? undefined : day.date,
      city: day.city,
      title: day.title,
      events: day.events.map(({ type, title, time }) => ({ type, title, time })),
    })),
  };
}
