function addressPart(address, ...keys) {
  for (const key of keys) {
    if (address?.[key]) return address[key];
  }
  return "";
}

export function addressFromGeocoderResult(result) {
  const components = result?.address || {};
  const street = [components.house_number, components.road].filter(Boolean).join(" ");
  const area = addressPart(components, "neighbourhood", "suburb", "quarter", "residential", "city_district", "hamlet");
  const placeName = (result?.name || addressPart(components, "building", "amenity", "shop", "tourism", "office", "house_name") || "").trim().slice(0, 120);
  const address = street || result?.display_name || placeName || "";
  const city = addressPart(components, "city", "town", "village", "municipality", "county");

  return {
    placeName,
    address: address.trim().slice(0, 300),
    area: area.slice(0, 120),
    city: city.slice(0, 80),
    state: (components.state || "").slice(0, 100),
    postalCode: (components.postcode || "").slice(0, 6),
  };
}
