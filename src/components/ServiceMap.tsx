/// <reference types="google.maps" />
import React, { useState, useEffect } from 'react';
import { 
  Map as MapIcon, 
  MapPin, 
  Navigation, 
  Search, 
  Building2, 
  Utensils, 
  Briefcase, 
  Compass, 
  ExternalLink, 
  ChevronRight
} from 'lucide-react';
import { 
  APIProvider, 
  Map, 
  AdvancedMarker, 
  Pin, 
  InfoWindow, 
  useMap, 
  useMapsLibrary
} from '@vis.gl/react-google-maps';

// Read API Key from platform secrets
const API_KEY =
  process.env.GOOGLE_MAPS_PLATFORM_KEY ||
  (import.meta as any).env?.VITE_GOOGLE_MAPS_PLATFORM_KEY ||
  (globalThis as any).GOOGLE_MAPS_PLATFORM_KEY ||
  '';
const hasValidKey = Boolean(API_KEY) && API_KEY !== 'YOUR_API_KEY' && API_KEY.trim() !== '';

// Fallback center when location is unavailable: Denver, CO (pilot area).
// Only a map center — no providers are shown until a live search returns them.
const DEFAULT_LOCATION = { lat: 39.7392, lng: -104.9903 };

interface ServiceProvider {
  id: string;
  name: string;
  address: string;
  category: 'parole' | 'pantry' | 'job';
  phone?: string;
  lat: number;
  lng: number;
  rating?: number;
}

// Inner Live Map Controller that integrates Places Library and Map Events
function LivePlacesSearchMap({ 
  userLocation, 
  category, 
  searchCity,
  onPlaceSelect,
  selectedPlace,
  setPlaces,
  places
}: {
  userLocation: google.maps.LatLngLiteral;
  category: 'all' | 'parole' | 'pantry' | 'job';
  searchCity: string;
  onPlaceSelect: (p: ServiceProvider | null) => void;
  selectedPlace: ServiceProvider | null;
  setPlaces: (p: ServiceProvider[]) => void;
  places: ServiceProvider[];
}) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');

  useEffect(() => {
    if (!map || !userLocation) return;
    map.panTo(userLocation);
  }, [map, userLocation]);

  useEffect(() => {
    if (!placesLib || !map) return;

    // Define search terms matching categories
    let queryText = '';
    const citySuffix = searchCity.trim() ? ` in ${searchCity}` : '';

    if (category === 'parole') {
      queryText = `parole office state corrections probation department${citySuffix}`;
    } else if (category === 'pantry') {
      queryText = `food pantry soup kitchen food bank crisis support${citySuffix}`;
    } else if (category === 'job') {
      queryText = `workforce career center employment services job training${citySuffix}`;
    } else {
      queryText = `community services social support agency food pantry job center${citySuffix}`;
    }

    const currentCenter = map.getCenter() || userLocation;

    placesLib.Place.searchByText({
      textQuery: queryText,
      fields: ['id', 'displayName', 'formattedAddress', 'location', 'rating', 'types'],
      locationBias: { center: currentCenter, radius: 15000 },
      maxResultCount: 15,
    })
    .then(({ places: rawPlaces }) => {
      if (!rawPlaces) {
        setPlaces([]);
        return;
      }

      const mapped: ServiceProvider[] = rawPlaces.map((p, idx) => {
        let cat: 'parole' | 'pantry' | 'job' = 'pantry';
        const typesStr = p.types?.join(' ').toLowerCase() || '';
        if (typesStr.includes('court') || typesStr.includes('government') || queryText.includes('parole')) {
          cat = 'parole';
        } else if (typesStr.includes('job') || typesStr.includes('education') || queryText.includes('workforce') || queryText.includes('career')) {
          cat = 'job';
        }

        return {
          id: p.id || `live-${idx}`,
          name: p.displayName || 'Service Provider',
          address: p.formattedAddress || 'No address provided',
          category: cat,
          lat: p.location?.lat() || userLocation.lat,
          lng: p.location?.lng() || userLocation.lng,
          rating: p.rating || 4.0
        };
      });

      setPlaces(mapped);
    })
    .catch((err) => {
      console.error('Google Places Search failed:', err);
      // Never substitute demo providers for real results.
      setPlaces([]);
    });
  }, [placesLib, map, category, searchCity, userLocation]);

  // Handle marker selection centering
  useEffect(() => {
    if (selectedPlace && map) {
      map.panTo({ lat: selectedPlace.lat, lng: selectedPlace.lng });
      map.setZoom(14);
    }
  }, [selectedPlace, map]);

  return (
    <>
      {/* Current location Marker */}
      {userLocation && (
        <AdvancedMarker position={userLocation} title="Your Location">
          <Pin background="#E11D48" glyphColor="#ffffff" scale={1.2}>
            <span className="text-[9px] font-bold font-mono">YOU</span>
          </Pin>
        </AdvancedMarker>
      )}

      {/* Discovered places Markers */}
      {places.map((place) => {
        const isSelected = selectedPlace?.id === place.id;
        let pinColor = '#D97706'; // Food Pantry: Amber
        if (place.category === 'parole') pinColor = '#141414'; // Parole: Dark Gray/Black
        if (place.category === 'job') pinColor = '#2563EB'; // Job: Blue

        return (
          <AdvancedMarker 
            key={place.id}
            position={{ lat: place.lat, lng: place.lng }}
            onClick={() => onPlaceSelect(place)}
          >
            <Pin 
              background={pinColor} 
              borderColor={isSelected ? '#FFFFFF' : pinColor}
              scale={isSelected ? 1.2 : 1.0}
            />
          </AdvancedMarker>
        );
      })}

      {/* Info Window for Selected Marker */}
      {selectedPlace && (
        <InfoWindow 
          position={{ lat: selectedPlace.lat, lng: selectedPlace.lng }}
          onCloseClick={() => onPlaceSelect(null)}
        >
          <div className="p-1 min-w-[200px] text-[#141414] font-sans">
            <span className={`inline-block text-[8px] font-extrabold uppercase tracking-widest px-1.5 py-0.5 rounded-sm mb-1.5 font-mono ${
              selectedPlace.category === 'parole' ? 'bg-zinc-800 text-white' :
              selectedPlace.category === 'job' ? 'bg-blue-100 text-blue-800' :
              'bg-amber-100 text-amber-800'
            }`}>
              {selectedPlace.category === 'parole' ? 'Supervision Office' :
               selectedPlace.category === 'job' ? 'Job Center' :
               'Food Pantry'}
            </span>
            <h4 className="font-bold text-sm leading-tight text-neutral-900 mb-1">{selectedPlace.name}</h4>
            <p className="text-xs text-neutral-600 mb-2 leading-normal">{selectedPlace.address}</p>
            {selectedPlace.phone && (
              <p className="text-xs font-mono font-medium text-neutral-700">Phone: {selectedPlace.phone}</p>
            )}
            <div className="mt-2.5 pt-2 border-t border-neutral-100 flex items-center justify-between">
              <a 
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedPlace.name + ' ' + selectedPlace.address)}`}
                target="_blank"
                rel="noreferrer referrer"
                className="text-[10px] font-bold text-amber-600 hover:text-amber-500 uppercase tracking-wider flex items-center gap-1"
              >
                Directions <ExternalLink size={10} />
              </a>
              {selectedPlace.rating && (
                <span className="text-[10px] font-semibold text-neutral-500 bg-neutral-100 px-1 py-0.5 rounded">
                  ★ {selectedPlace.rating.toFixed(1)}
                </span>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export default function ServiceMap() {
  const [activeCategory, setActiveCategory] = useState<'all' | 'parole' | 'pantry' | 'job'>('all');
  const [userLocation, setUserLocation] = useState<google.maps.LatLngLiteral | null>(null);
  const [cityInput, setCityInput] = useState('');
  const [activeSearchCity, setActiveSearchCity] = useState('');
  const [locationStatus, setLocationStatus] = useState<'requesting' | 'granted' | 'default' | 'error'>('requesting');
  const [places, setPlaces] = useState<ServiceProvider[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<ServiceProvider | null>(null);

  // Load User Location via Geolocation API
  useEffect(() => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setUserLocation({
            lat: position.coords.latitude,
            lng: position.coords.longitude
          });
          setLocationStatus('granted');
        },
        (error) => {
          console.warn('Geolocation failed or rejected:', error);
          setUserLocation(DEFAULT_LOCATION);
          setLocationStatus('default');
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      setUserLocation(DEFAULT_LOCATION);
      setLocationStatus('default');
    }
  }, []);

  const handleCitySearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearchCity(cityInput);
    
    // Live mode searches around the map center for this city; without a
    // Maps key the empty state below explains the map is not configured.
  };

  const handlePlaceSelectAndCenter = (place: ServiceProvider) => {
    setSelectedPlace(place);
  };

  return (
    <div className="bg-white border border-[#141414] p-4 sm:p-6 shadow-sm overflow-hidden space-y-6">
      
      {/* Search Header and Category Tabs */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#141414]/10 pb-6">
        <div className="space-y-1">
          <h4 className="text-xl font-bold flex items-center gap-2">
            <MapIcon size={20} className="text-[#141414]" /> Service Provider Map
          </h4>
          <p className="text-xs text-neutral-500 font-mono uppercase tracking-wider">
            {locationStatus === 'granted' ? 'Using Live Browser Location' : 'Location unavailable — showing Denver, CO area'}
          </p>
        </div>

        {/* Custom City and Location Search Input */}
        <form onSubmit={handleCitySearchSubmit} className="flex gap-2 w-full md:w-auto max-w-md">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 opacity-40" size={16} />
            <input 
              type="text" 
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              placeholder="Enter city (e.g. Denver, Aurora)"
              className="w-full text-xs font-medium uppercase tracking-wider bg-transparent border border-[#141414] py-3 pl-10 pr-4 focus:outline-none focus:ring-1 focus:ring-[#141414]/10 transition-colors placeholder:text-neutral-400"
            />
          </div>
          <button 
            type="submit" 
            className="bg-[#141414] text-[#E4E3E0] text-xs font-bold uppercase tracking-widest px-4 py-3 hover:opacity-90 select-none cursor-pointer"
          >
            Go
          </button>
        </form>
      </div>

      {/* Primary Category Select Layout */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button 
          onClick={() => { setActiveCategory('all'); setSelectedPlace(null); }}
          className={`py-3 px-2 text-xs font-bold uppercase tracking-widest border transition-all select-none cursor-pointer text-center flex items-center justify-center gap-1.5 ${
            activeCategory === 'all' 
              ? 'bg-[#141414] border-[#141414] text-white' 
              : 'border-neutral-200 hover:border-[#141414] text-neutral-600 hover:text-[#141414]'
          }`}
        >
          <Compass size={14} /> All Nearby
        </button>
        <button 
          onClick={() => { setActiveCategory('parole'); setSelectedPlace(null); }}
          className={`py-3 px-2 text-xs font-bold uppercase tracking-widest border transition-all select-none cursor-pointer text-center flex items-center justify-center gap-1.5 ${
            activeCategory === 'parole' 
              ? 'bg-zinc-800 border-zinc-800 text-white' 
              : 'border-neutral-200 hover:border-[#141414] text-neutral-600 hover:text-zinc-800'
          }`}
        >
          <Building2 size={14} /> Parole Offices
        </button>
        <button 
          onClick={() => { setActiveCategory('pantry'); setSelectedPlace(null); }}
          className={`py-3 px-2 text-xs font-bold uppercase tracking-widest border transition-all select-none cursor-pointer text-center flex items-center justify-center gap-1.5 ${
            activeCategory === 'pantry' 
              ? 'bg-amber-600 border-amber-600 text-white' 
              : 'border-neutral-200 hover:border-[#141414] text-neutral-600 hover:text-amber-600'
          }`}
        >
          <Utensils size={14} /> Food Pantries
        </button>
        <button 
          onClick={() => { setActiveCategory('job'); setSelectedPlace(null); }}
          className={`py-3 px-2 text-xs font-bold uppercase tracking-widest border transition-all select-none cursor-pointer text-center flex items-center justify-center gap-1.5 ${
            activeCategory === 'job' 
              ? 'bg-blue-600 border-blue-600 text-white' 
              : 'border-neutral-200 hover:border-[#141414] text-neutral-600 hover:text-blue-600'
          }`}
        >
          <Briefcase size={14} /> Job Centers
        </button>
      </div>

      {hasValidKey ? (
        /* Live Google Map Interactive Wrapper */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          {/* List panel */}
          <div className="lg:col-span-1 h-[500px] overflow-y-auto border border-[#141414]/10 space-y-2 pr-1 divide-y divide-neutral-100">
            {places.length === 0 ? (
              <div className="p-8 text-center text-neutral-500 font-medium">
                No active service providers found in this area. Try searching another district or city.
              </div>
            ) : (
              places.map(place => (
                <div 
                  key={place.id}
                  onClick={() => handlePlaceSelectAndCenter(place)}
                  className={`p-4 transition-all duration-200 cursor-pointer text-left select-none ${
                    selectedPlace?.id === place.id 
                      ? 'bg-neutral-50 border-l-4 border-[#141414]' 
                      : 'hover:bg-neutral-50/50 border-l-4 border-transparent'
                  }`}
                >
                  <span className={`inline-block text-[8px] font-black uppercase tracking-wider font-mono px-1.5 py-0.5 rounded-sm mb-1 ${
                    place.category === 'parole' ? 'bg-zinc-800 text-white' :
                    place.category === 'job' ? 'bg-blue-100 text-blue-800' :
                    'bg-amber-100 text-amber-800'
                  }`}>
                    {place.category === 'parole' ? 'Supervision' :
                     place.category === 'job' ? 'Job Center' :
                     'Food Pantry'}
                  </span>
                  <h5 className="font-bold text-neutral-900 text-sm mb-1 leading-tight">{place.name}</h5>
                  <p className="text-xs text-neutral-500 mb-2 leading-normal">{place.address}</p>
                  <div className="flex justify-between items-center text-[10px] text-neutral-500 font-mono">
                    <span>★ {place.rating?.toFixed(1) || '4.0'}</span>
                    <span className="font-bold text-amber-600 flex items-center gap-0.5 hover:underline">
                      Focus on Map <ChevronRight size={10} />
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Interactive Map Box */}
          <div className="lg:col-span-2 relative h-[500px] border border-[#141414] rounded-sm shadow-inner overflow-hidden">
            <APIProvider apiKey={API_KEY} version="weekly" libraries={['places', 'marker', 'geometry', 'core']}>
              <Map
                defaultCenter={userLocation || DEFAULT_LOCATION}
                defaultZoom={12}
                mapId="DEMO_MAP_ID"
                clickableIcons={false}
                style={{ width: '100%', height: '100%' }}
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                onClick={() => setSelectedPlace(null)}
              >
                <LivePlacesSearchMap 
                  userLocation={userLocation || DEFAULT_LOCATION}
                  category={activeCategory}
                  searchCity={activeSearchCity}
                  onPlaceSelect={setSelectedPlace}
                  selectedPlace={selectedPlace}
                  setPlaces={setPlaces}
                  places={places}
                />
              </Map>
            </APIProvider>

            {/* Float Floating Action Button: Locate Current Location */}
            <button 
              onClick={() => {
                if (navigator.geolocation) {
                  setLocationStatus('requesting');
                  navigator.geolocation.getCurrentPosition(
                    (position) => {
                      setUserLocation({
                        lat: position.coords.latitude,
                        lng: position.coords.longitude
                      });
                      setLocationStatus('granted');
                    },
                    () => {
                      setLocationStatus('default');
                    }
                  );
                }
              }}
              className="absolute bottom-4 right-4 bg-[#141414] text-white p-3 rounded-full hover:opacity-90 active:scale-95 transition-all shadow-lg select-none cursor-pointer"
              title="Locate Current Location"
            >
              <Navigation size={18} className="rotate-45" />
            </button>
          </div>
        </div>
      ) : (
        /* No Maps key configured: honest empty state, no demo providers */
        <div className="border border-[#141414]/10 p-8 text-center space-y-2">
          <MapPin size={24} className="mx-auto text-neutral-400" />
          <p className="font-bold text-neutral-900">Nearby services map is not available right now</p>
          <p className="text-xs text-neutral-500 max-w-md mx-auto leading-relaxed">
            Live lookup of parole offices, food pantries, and job centers needs the
            Google Maps key configured for this app. Until then, use the Resources
            list or search Google Maps for services near you.
          </p>
          <a
            href="https://www.google.com/maps/search/?api=1&query=food+pantry+job+center+near+me"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 hover:underline uppercase tracking-wider"
          >
            Open Google Maps <ExternalLink size={10} />
          </a>
        </div>
      )}
    </div>
  );
}
