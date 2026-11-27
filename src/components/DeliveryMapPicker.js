"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LocateFixed, Search } from "lucide-react";
import { addressFromGeocoderResult } from "@/lib/geocoding";

const MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const INDIA_CENTER = { latitude: 22.9734, longitude: 78.6569 };

async function lookupAddress(parameters) {
  const query = new URLSearchParams(parameters);
  const response = await fetch(`/api/v1/geocode?${query}`, { headers: { Accept: "application/json" } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "address_lookup_unavailable");
  return data.results || [];
}

export default function DeliveryMapPicker({ onLocationSelect, selectedLocation }) {
  const mapElement = useRef(null);
  const mapInstance = useRef(null);
  const maplibreRef = useRef(null);
  const marker = useRef(null);
  const onLocationSelectRef = useRef(onLocationSelect);
  const selectedLocationRef = useRef(selectedLocation);
  const selectCoordinatesRef = useRef(null);
  const selectionVersion = useRef(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapStatus, setMapStatus] = useState("Loading map…");
  const [message, setMessage] = useState("");

  useEffect(() => { onLocationSelectRef.current = onLocationSelect; }, [onLocationSelect]);
  useEffect(() => { selectedLocationRef.current = selectedLocation; }, [selectedLocation]);

  const showMarker = useCallback((map, latitude, longitude, zoom = 15) => {
    const position = [Number(longitude), Number(latitude)];
    map.flyTo({ center: position, zoom: Math.max(map.getZoom(), zoom), essential: true });
    if (!marker.current) {
      marker.current = new maplibreRef.current.Marker({ color: "#e78a70", draggable: true })
        .setLngLat(position)
        .addTo(map);
      marker.current.on("dragend", () => {
        const location = marker.current.getLngLat();
        void selectCoordinatesRef.current?.(location.lat, location.lng);
      });
    } else {
      marker.current.setLngLat(position);
    }
  }, []);

  const selectCoordinates = useCallback(async (latitude, longitude) => {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;

    const version = ++selectionVersion.current;
    if (mapInstance.current) showMarker(mapInstance.current, lat, lng);
    setResults([]);
    setMessage("Looking up this address…");
    setLocating(false);

    try {
      const matches = await lookupAddress({ lat: String(lat), lon: String(lng) });
      if (version !== selectionVersion.current) return;
      const place = matches[0];
      const address = addressFromGeocoderResult(place);
      onLocationSelectRef.current({ latitude: lat, longitude: lng, ...address });
      setMessage(place ? "Address selected. Check the filled fields and correct anything needed." : "Location selected. Enter the address and PIN manually if they did not fill in.");
    } catch {
      if (version !== selectionVersion.current) return;
      onLocationSelectRef.current({ latitude: lat, longitude: lng, addressLookupFailed: true });
      setMessage("Location selected, but address lookup failed. Fill in the address and PIN manually.");
    }
  }, [showMarker]);

  useEffect(() => { selectCoordinatesRef.current = selectCoordinates; }, [selectCoordinates]);

  useEffect(() => {
    let active = true;
    let map;
    let clickListener;
    let loadListener;
    let errorListener;

    import("maplibre-gl").then((maplibre) => {
      if (!active || !mapElement.current) return;
      maplibreRef.current = maplibre;
      // MapLibre's worker is a separate asset; let Next/Turbopack emit its URL.
      maplibre.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
      map = new maplibre.Map({
        container: mapElement.current,
        style: MAP_STYLE,
        center: [INDIA_CENTER.longitude, INDIA_CENTER.latitude],
        zoom: 5,
        attributionControl: true,
        keyboard: true,
        cooperativeGestures: true,
      });
      map.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
      mapInstance.current = map;
      clickListener = (event) => { void selectCoordinatesRef.current?.(event.lngLat.lat, event.lngLat.lng); };
      loadListener = () => {
        if (!active) return;
        setMapReady(true);
        setMapStatus("");
        const saved = selectedLocationRef.current;
        if (saved?.latitude != null && saved?.longitude != null) showMarker(map, saved.latitude, saved.longitude);
      };
      errorListener = () => {
        if (active && !map.isStyleLoaded()) setMapStatus("The map could not load. You can still enter your address and PIN manually.");
      };
      map.on("click", clickListener);
      map.once("load", loadListener);
      map.on("error", errorListener);
    }).catch(() => {
      if (active) setMapStatus("The map could not load. You can still enter your address and PIN manually.");
    });

    return () => {
      active = false;
      selectionVersion.current += 1;
      if (map && clickListener) map.off("click", clickListener);
      if (map && errorListener) map.off("error", errorListener);
      if (marker.current) marker.current.remove();
      marker.current = null;
      map?.remove();
      mapInstance.current = null;
      maplibreRef.current = null;
    };
  }, [showMarker]);

  useEffect(() => {
    if (!mapReady || selectedLocation?.latitude == null || selectedLocation?.longitude == null) return;
    if (!Number.isFinite(Number(selectedLocation.latitude)) || !Number.isFinite(Number(selectedLocation.longitude))) return;
    showMarker(mapInstance.current, selectedLocation.latitude, selectedLocation.longitude);
  }, [mapReady, selectedLocation?.latitude, selectedLocation?.longitude, showMarker]);

  async function search(event) {
    event.preventDefault();
    const normalized = query.trim();
    if (normalized.length < 3) { setMessage("Enter at least 3 characters to search for an area or address."); return; }
    const version = ++selectionVersion.current;
    setSearching(true);
    setResults([]);
    setMessage("");
    try {
      const matches = await lookupAddress({ q: normalized });
      if (version !== selectionVersion.current) return;
      setResults(matches);
      setMessage(matches.length ? `Choose a result for ${normalized}.` : "No matching Indian addresses found. Try another area or PIN code.");
    } catch {
      if (version === selectionVersion.current) setMessage("Address search is temporarily unavailable. You can still choose a point on the map or enter the address manually.");
    } finally {
      if (version === selectionVersion.current) setSearching(false);
    }
  }

  function chooseResult(place) {
    const latitude = Number(place.lat);
    const longitude = Number(place.lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    selectionVersion.current += 1;
    setResults([]);
    setSearching(false);
    if (mapInstance.current) showMarker(mapInstance.current, latitude, longitude, 16);
    onLocationSelectRef.current({ latitude, longitude, ...addressFromGeocoderResult(place) });
    setMessage("Address selected. Check the filled fields and correct anything needed.");
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) { setMessage("This browser does not support location access. Search for an area or enter the address manually."); return; }
    setLocating(true);
    setMessage("Finding your current location…");
    navigator.geolocation.getCurrentPosition(
      (position) => { void selectCoordinatesRef.current?.(position.coords.latitude, position.coords.longitude); },
      (error) => {
        setLocating(false);
        setMessage(error.code === error.PERMISSION_DENIED ? "Location access was not allowed. Search for an area or enter the address manually instead." : "Could not get your current location. Search for an area or enter the address manually instead.");
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }

  return <div className="delivery-map-picker">
    <form className="map-search-form" role="search" onSubmit={search}>
      <label className="sr-only" htmlFor="delivery-location-search">Search an area or address</label>
      <input id="delivery-location-search" value={query} onChange={(event) => { selectionVersion.current += 1; setQuery(event.target.value); setResults([]); setSearching(false); setMessage(""); }} placeholder="Search an area or address in India" autoComplete="street-address" />
      <button className="button button-dark" type="submit" disabled={searching}>{searching ? "Searching…" : <><Search size={15} /> Search</>}</button>
    </form>
    <button className="map-location-button" type="button" onClick={useCurrentLocation} disabled={locating}><LocateFixed size={15} />{locating ? "Finding location…" : "Use my current location"}</button>
    {results.length > 0 && <ul className="map-search-results" aria-label="Address search results">{results.map((place, index) => <li key={place.place_id || `${place.display_name}-${index}`}><button type="button" onClick={() => chooseResult(place)}>{place.display_name}</button></li>)}</ul>}
    <div className="delivery-map-shell">
      <div ref={mapElement} className="delivery-map-canvas" role="application" aria-label="Map for choosing your delivery location. Click the map or move the marker to select a location." />
      {!mapReady && <div className="delivery-map-fallback" role="status">{mapStatus}</div>}
    </div>
    <p className="map-keyboard-hint">Click the map, drag the marker, or use the map controls to choose a location. Map attribution is shown on the map.</p>
    {message && <p className="map-status" role="status" aria-live="polite">{message}</p>}
  </div>;
}
