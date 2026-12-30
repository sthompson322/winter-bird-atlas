WINTER BIRD ATLAS

DESCRIPTION
-----------
Winter Bird Atlas is an interactive D3.js dashboard of winter bird feeder
sightings across the US (Lower 48 States), from 1988-89 to 2023-24. It
combines the Project FeederWatch dataset (https://feederwatch.org/explore/raw-dataset-requests/)
with Berkeley Earth winter temperatures (https://berkeleyearth.org/data/).

Pick a species, a range of winters and a region to see a map of where that species of
bird was reported, how often it was reported each winter, winter
temperature anomalies, range changes by decade, and how unusual winters
for the bird line up with unusually warm or cold winters.

INSTALLATION
------------
You need Python 3, a web browser and an internet connection. The data is
already built and included in code/. Open a terminal in the folder
that contains this README.

EXECUTION
---------
  python3 -m http.server 8765 -d code

Then open http://localhost:8765. Choose a species, press play on the map,
and click a grid cell to compare it with its region.
