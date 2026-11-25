"""
Generates a realistic municipal traffic detector dataset (Calibrated PeMS-style).
Includes timestamp, intersection ID, approach direction, vehicle counts,
flow rates (vph), average speeds, and occupancy percentages with diurnal peaks.
Clearly labelled as a benchmark calibration dataset.
"""

import os
import pandas as pd
import numpy as np

def generate_sample_traffic_csv(output_path="data/sample_traffic_pems.csv", num_hours=48):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    np.random.seed(42)

    # 15-minute intervals over 48 hours = 192 timesteps
    timestamps = pd.date_range(start="2026-10-01 00:00:00", periods=num_hours * 4, freq="15min")
    intersections = [0, 1, 2, 3]
    approaches = ['Northbound', 'Southbound', 'Eastbound', 'Westbound']

    rows = []
    for ts in timestamps:
        hour = ts.hour + ts.minute / 60.0
        # Morning peak (7:30 - 9:30 AM) and Evening peak (16:30 - 18:30 PM)
        morning_peak = np.exp(-0.5 * ((hour - 8.5) / 1.2) ** 2)
        evening_peak = np.exp(-0.5 * ((hour - 17.5) / 1.5) ** 2)
        diurnal_factor = 0.25 + 0.55 * (morning_peak + evening_peak) + 0.2 * np.sin((hour - 6) * np.pi / 12)
        diurnal_factor = max(0.15, min(1.3, diurnal_factor))

        for nid in intersections:
            for app in approaches:
                # Approach corridor bias: East/West are heavier arterials
                corridor_mult = 1.25 if app in ['Eastbound', 'Westbound'] else 0.95
                base_flow = 450.0 * diurnal_factor * corridor_mult
                noise = np.random.normal(0, 30.0)
                flow_vph = max(20.0, base_flow + noise)

                # Vehicle count in 15 min interval
                veh_count = int(round(flow_vph / 4.0))

                # Speed inversely related to density/flow (Greenshields model approximation)
                free_flow_speed = 52.0  # km/h
                speed_drop = (flow_vph / 750.0) * 28.0
                avg_speed = max(12.0, min(55.0, free_flow_speed - speed_drop + np.random.normal(0, 3.0)))

                # Occupancy percentage
                occupancy = min(96.0, max(3.0, (flow_vph / 700.0) * 45.0 + np.random.normal(0, 2.5)))

                # Inject occasional NaN (1.5% probability) to demonstrate data cleaning
                if np.random.rand() < 0.015:
                    avg_speed = np.nan
                if np.random.rand() < 0.015:
                    occupancy = np.nan

                rows.append({
                    "timestamp": ts.strftime("%Y-%m-%d %H:%M:%S"),
                    "intersection_id": nid,
                    "approach": app,
                    "vehicle_count": veh_count,
                    "flow_rate_vph": round(flow_vph, 1),
                    "avg_speed_kmh": round(avg_speed, 1) if not np.isnan(avg_speed) else np.nan,
                    "occupancy_pct": round(occupancy, 1) if not np.isnan(occupancy) else np.nan
                })

    df = pd.DataFrame(rows)
    df.to_csv(output_path, index=False)
    print(f"Generated {len(df)} records in {output_path}")
    return df

if __name__ == "__main__":
    generate_sample_traffic_csv()
