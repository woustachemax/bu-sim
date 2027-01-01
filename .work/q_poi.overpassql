[out:json][timeout:60];
(
  nwr["tourism"="artwork"](42.345,-71.125,42.356,-71.09);
  nwr["name"~"Nud Pob|Pavement|Dugout|Anthony|Free at Last|Rhett|Fuller|Rock|Citgo|Agganis|Marsh",i](42.345,-71.125,42.356,-71.09);
  nwr["amenity"~"restaurant|cafe|bar|pub|fast_food"]["addr:street"="Commonwealth Avenue"](42.345,-71.125,42.356,-71.09);
);
out center tags;
