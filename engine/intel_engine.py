import pandas as pd
import requests
import zipfile
import io
import json
import os

DATA_OUTPUT_PATH = os.path.join(os.path.dirname(__file__), '../data/intel_feed.json')
GDELT_URL = "http://data.gdeltproject.org/gdeltv2/lastupdate.txt"

def fetch_data():
    try:
        r = requests.get(GDELT_URL)
        latest_url = r.text.split('\n')[0].split(' ')[2]
        
        r_zip = requests.get(latest_url)
        z = zipfile.ZipFile(io.BytesIO(r_zip.content))
        
        df = pd.read_csv(
            z.open(z.namelist()[0]), 
            sep='\t', header=None,
            usecols=[26, 30, 53, 54, 56],
            names=['EventCode', 'Intensity', 'Lat', 'Lon', 'Location']
        )

        df['EventCode'] = df['EventCode'].astype(str)
        
        mask_type = df['EventCode'].str.startswith(('14', '19'))
        mask_conflict = df['Intensity'] < -2.0
        
        df_filtered = df[mask_type & mask_conflict].copy()
        df_filtered.dropna(subset=['Lat', 'Lon'], inplace=True)

        os.makedirs(os.path.dirname(DATA_OUTPUT_PATH), exist_ok=True)
        
        with open(DATA_OUTPUT_PATH, 'w') as f:
            json.dump(df_filtered.to_dict(orient='records'), f)
            
        print(f"Update Complete. {len(df_filtered)} targets identified.")

    except Exception as e:
        print(f"CRITICAL FAILURE: {e}")

if __name__ == "__main__":
    fetch_data()