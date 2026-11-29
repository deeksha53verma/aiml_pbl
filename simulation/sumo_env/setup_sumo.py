"""
Generates SUMO routes.rou.xml and sim.sumocfg for the 4-intersection traffic grid.
Supports configurable traffic demand flows and emergency ambulance routing.
"""

import os
import xml.etree.ElementTree as ET
from xml.dom import minidom

SUMO_DIR = os.path.dirname(os.path.abspath(__file__))

def generate_routes_xml(demand_level: str = "medium"):
    """
    Generate routes.rou.xml with passenger vehicle flows and emergency vehicle definition.
    Demand levels:
      - low: ~300 veh/hr per corridor
      - medium: ~700 veh/hr per corridor
      - high: ~1200 veh/hr per corridor
    """
    vehs_per_hour = {
        "low": 350,
        "medium": 720,
        "high": 1200
    }.get(demand_level, 720)

    period = 3600.0 / vehs_per_hour

    routes_content = f"""<routes xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://sumo.dlr.de/xsd/routes_file.xsd">
    <!-- Vehicle Types -->
    <vType id="passenger" vClass="passenger" accel="2.6" decel="4.5" sigma="0.4" length="4.8" minGap="2.5" maxSpeed="14.0" color="yellow"/>
    <vType id="passenger_fast" vClass="passenger" accel="3.0" decel="4.5" sigma="0.3" length="4.8" minGap="2.5" maxSpeed="16.5" color="cyan"/>
    <vType id="ambulance" vClass="emergency" guiShape="emergency" speedFactor="1.5" accel="4.0" decel="5.0" sigma="0.0" length="6.8" minGap="2.0" maxSpeed="25.0" color="red"/>

    <!-- Corridor Routes -->
    <route id="r_W_to_E_south" edges="left0A0 A0B0 B0right0"/>
    <route id="r_E_to_W_south" edges="right0B0 B0A0 A0left0"/>
    <route id="r_W_to_E_north" edges="left1A1 A1B1 B1right1"/>
    <route id="r_E_to_W_north" edges="right1B1 B1A1 A1left1"/>
    
    <route id="r_S_to_N_west" edges="bottom0A0 A0A1 A1top0"/>
    <route id="r_N_to_S_west" edges="top0A1 A1A0 A0bottom0"/>
    <route id="r_S_to_N_east" edges="bottom1B0 B0B1 B1top1"/>
    <route id="r_N_to_S_east" edges="top1B1 B1B0 B0bottom1"/>

    <!-- Turning Routes for realistic network dynamics -->
    <route id="r_turn_W_to_N" edges="left0A0 A0A1 A1top0"/>
    <route id="r_turn_S_to_E" edges="bottom0A0 A0B0 B0right0"/>
    <route id="r_turn_E_to_S" edges="right1B1 B1B0 B0bottom1"/>
    <route id="r_turn_N_to_W" edges="top1B1 B1A1 A1left1"/>

    <!-- Baseline Periodic Flows across both Lane 0 (Right) and Lane 1 (Left) -->
    <flow id="flow_WE_s" route="r_W_to_E_south" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_EW_s" route="r_E_to_W_south" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_WE_n" route="r_W_to_E_north" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_EW_n" route="r_E_to_W_north" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>

    <flow id="flow_SN_w" route="r_S_to_N_west" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_NS_w" route="r_N_to_S_west" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_SN_e" route="r_S_to_N_east" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>
    <flow id="flow_NS_e" route="r_N_to_S_east" type="passenger" begin="0" end="3600" period="{period:.2f}" departLane="random" departSpeed="max"/>

    <!-- Turning flows using dedicated Left/Right turning lanes -->
    <flow id="flow_turn_1" route="r_turn_W_to_N" type="passenger_fast" begin="10" end="3600" period="{period*2.5:.2f}" departLane="1" departSpeed="max"/>
    <flow id="flow_turn_2" route="r_turn_S_to_E" type="passenger_fast" begin="15" end="3600" period="{period*2.5:.2f}" departLane="0" departSpeed="max"/>
    <flow id="flow_turn_3" route="r_turn_E_to_S" type="passenger_fast" begin="20" end="3600" period="{period*2.5:.2f}" departLane="1" departSpeed="max"/>
    <flow id="flow_turn_4" route="r_turn_N_to_W" type="passenger_fast" begin="25" end="3600" period="{period*2.5:.2f}" departLane="0" departSpeed="max"/>
</routes>
"""
    route_file = os.path.join(SUMO_DIR, "routes.rou.xml")
    with open(route_file, "w") as f:
        f.write(routes_content.strip())
    print(f"Generated {route_file} with demand={demand_level} (period={period:.2f}s)")
    return route_file


def generate_sumocfg():
    """Generate sim.sumocfg linking net and routes."""
    cfg_content = """<configuration xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://sumo.dlr.de/xsd/sumoConfiguration.xsd">
    <input>
        <net-file value="grid4.net.xml"/>
        <route-files value="routes.rou.xml"/>
    </input>
    <time>
        <begin value="0"/>
        <end value="3600"/>
        <step-length value="0.5"/>
    </time>
    <processing>
        <time-to-teleport value="-1"/>
        <waiting-time-memory value="1000"/>
    </processing>
    <report>
        <no-step-log value="true"/>
        <no-warnings value="true"/>
    </report>
</configuration>
"""
    cfg_file = os.path.join(SUMO_DIR, "sim.sumocfg")
    with open(cfg_file, "w") as f:
        f.write(cfg_content.strip())
    print(f"Generated {cfg_file}")
    return cfg_file

if __name__ == "__main__":
    generate_routes_xml("medium")
    generate_sumocfg()
