import { readFile } from 'node:fs/promises';
import { parseDaycares } from '../src/data/daycareSchema.mjs';
import { parseDayTripParking, parseDayTrips } from '../src/data/dayTripSchema.mjs';
import { parseAdultDermatologists, parseColonoscopySpecialists, parseLibraryEvents, parsePediatricDentists } from '../src/data/schemas.mjs';
import { parseObGynProviders } from '../src/data/obGynSchema.mjs';
import { parseBreastSurgeons } from '../src/data/breastSurgeonSchema.mjs';
import { parseRestaurants } from '../src/data/restaurantSchema.mjs';
import { loadMealData } from './load-meal-data.mjs';

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const trips = parseDayTrips(await readJson('src/data/day-trips.json'));
const daycares = parseDaycares(await readJson('src/data/daycare.json'));
const tripParking = parseDayTripParking(await readJson('src/data/day-trip-parking.json'), trips.map((trip) => trip.id));
const events = parseLibraryEvents(await readJson('src/data/library-events.json'));
const dentists = parsePediatricDentists(await readJson('src/data/pediatric-dentists.json'));
const dermatologists = parseAdultDermatologists(await readJson('src/data/adult-dermatologists.json'));
const colonoscopy = parseColonoscopySpecialists(await readJson('src/data/colonoscopy-specialists.json'));
const obGyn = parseObGynProviders(await readJson('src/data/ob-gyn.json'));
const breastSurgeons = parseBreastSurgeons(await readJson('src/data/breast-surgeons.json'));
const restaurants = parseRestaurants(await readJson('src/data/restaurants.json'));
const meals = await loadMealData();

const eventLibraryTowns = new Map([
  ['Maurice M. Pine Library', 'Fair Lawn'],
  ['Glen Rock Public Library', 'Glen Rock'],
  ['New Milford Public Library', 'New Milford'],
  ['Northvale Public Library', 'Northvale'],
]);
const eventRangePattern = /^\d{4}-\d{2}-\d{2}(?: – \d{4}-\d{2}-\d{2})?$/;
console.log(`Validated daycare evidence: ${daycares.length} branch records with field-level sources.`);
for (const [index, event] of events.entries()) {
  const town = eventLibraryTowns.get(event.library);
  if (!town || !event.location.includes(town)) throw new Error(`library-events[${index}]: expected a supported library and matching town`);
  if (!event.verifiedDate) throw new Error(`library-events[${index}].verifiedDate: source verification date is required`);
  if (!eventRangePattern.test(event.dateRange)) throw new Error(`library-events[${index}].dateRange: expected YYYY-MM-DD or YYYY-MM-DD – YYYY-MM-DD`);
  const dates = event.dateRange.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  if (dates.at(-1) < dates[0]) throw new Error(`library-events[${index}].dateRange: end date must not precede start date`);
}

console.log(`Validated strict public schemas: ${trips.length} trips, ${Object.keys(tripParking).length} parking rules, ${events.length} events, ${dentists.length} dentists, ${dermatologists.length} dermatologists, ${colonoscopy.length} colonoscopy specialists, ${obGyn.length} OB/GYN providers, ${breastSurgeons.length} breast surgeons, ${restaurants.length} restaurants.`);
console.log(`Validated Meal Builder data: ${meals.ingredients.length} ingredients, ${meals.ingredients.filter((item) => item.visible).length} visible Starter choices, ${meals.recipes.length} recipes.`);
