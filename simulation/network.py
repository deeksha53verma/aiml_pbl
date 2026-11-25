"""
Road Network Topology for 4-Intersection 2x2 Grid Traffic Network.
Defines coordinates, arterial road segments, capacities, adjacency matrix,
and approach lanes for cooperative multi-agent control.
"""

from typing import Dict, List, Tuple
import numpy as np


class IntersectionNode:
    def __init__(self, node_id: int, name: str, x: float, y: float):
        self.node_id = node_id
        self.name = name
        self.x = x
        self.y = y
        # Approaches: 'N', 'S', 'E', 'W'
        self.inbound_links: Dict[str, str] = {}   # direction -> link_id
        self.outbound_links: Dict[str, str] = {}  # direction -> link_id


class RoadLink:
    def __init__(
        self,
        link_id: str,
        from_node: int,
        to_node: int,
        direction: str,
        length: float = 300.0,
        speed_limit: float = 13.89,  # ~50 km/h in m/s
        lanes: int = 2,
        capacity: int = 24,         # maximum vehicles before physical spillback
        is_internal: bool = True
    ):
        self.link_id = link_id
        self.from_node = from_node
        self.to_node = to_node
        self.direction = direction     # 'N', 'S', 'E', 'W' entering target
        self.length = length
        self.speed_limit = speed_limit
        self.lanes = lanes
        self.capacity = capacity
        self.is_internal = is_internal
        
        # Dynamic incident state
        self.is_blocked: bool = False
        self.blockage_factor: float = 1.0  # 1.0 = normal, 0.1 = severe blockage


class TrafficNetwork:
    """
    2x2 Grid Topology with 4 Intersections:
    
       [In_N0]          [In_N1]
          |                |
          v                v
     +---------+  E01   +---------+  Out_E1
     | Node 0  | ---->  | Node 1  | ------->
     |  (NW)   | <----  |  (NE)   |
     +---------+  E10   +---------+
       |     ^            |     ^
   E02 |     | E20    E13 |     | E31
       v     |            v     |
     +---------+  E23   +---------+  Out_E3
     | Node 2  | ---->  | Node 3  | ------->
     |  (SW)   | <----  |  (SE)   |
     +---------+  E32   +---------+
          |                |
          v                v
       [Out_S2]         [Out_S3]
    """

    def __init__(self):
        # 4 Intersections in 2x2 grid
        # Coordinates in simulation meters
        self.nodes: Dict[int, IntersectionNode] = {
            0: IntersectionNode(0, "NW_Intersection", 250.0, 250.0),
            1: IntersectionNode(1, "NE_Intersection", 650.0, 250.0),
            2: IntersectionNode(2, "SW_Intersection", 250.0, 650.0),
            3: IntersectionNode(3, "SE_Intersection", 650.0, 650.0),
        }

        # Internal arterial road links connecting the 4 intersections
        # Length 400m, 2 lanes each, capacity ~28 cars per link
        self.links: Dict[str, RoadLink] = {}

        # Horizontal links
        self._add_link("link_0_to_1", 0, 1, direction="W", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_1_to_0", 1, 0, direction="E", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_2_to_3", 2, 3, direction="W", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_3_to_2", 3, 2, direction="E", length=400.0, capacity=28, is_internal=True)

        # Vertical links
        self._add_link("link_0_to_2", 0, 2, direction="N", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_2_to_0", 2, 0, direction="S", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_1_to_3", 1, 3, direction="N", length=400.0, capacity=28, is_internal=True)
        self._add_link("link_3_to_1", 3, 1, direction="S", length=400.0, capacity=28, is_internal=True)

        # External boundary entry links (incoming from city perimeter)
        self._add_link("in_bound_N0", -1, 0, direction="N", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_W0", -1, 0, direction="W", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_N1", -1, 1, direction="N", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_E1", -1, 1, direction="E", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_S2", -1, 2, direction="S", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_W2", -1, 2, direction="W", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_S3", -1, 3, direction="S", length=250.0, capacity=25, is_internal=False)
        self._add_link("in_bound_E3", -1, 3, direction="E", length=250.0, capacity=25, is_internal=False)

        # External boundary exit links (leaving the grid)
        self._add_link("out_bound_N0", 0, -1, direction="N", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_W0", 0, -1, direction="W", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_N1", 1, -1, direction="N", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_E1", 1, -1, direction="E", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_S2", 2, -1, direction="S", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_W2", 2, -1, direction="W", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_S3", 3, -1, direction="S", length=250.0, capacity=50, is_internal=False)
        self._add_link("out_bound_E3", 3, -1, direction="E", length=250.0, capacity=50, is_internal=False)

        # Map inbound links for each intersection
        self._setup_node_links()

        # Build Adjacency Matrix A (4x4) with self-loops
        self.adj_matrix = np.array([
            [1.0, 1.0, 1.0, 0.0],  # Node 0 connected to 0, 1, 2
            [1.0, 1.0, 0.0, 1.0],  # Node 1 connected to 1, 0, 3
            [1.0, 0.0, 1.0, 1.0],  # Node 2 connected to 2, 0, 3
            [0.0, 1.0, 1.0, 1.0]   # Node 3 connected to 3, 1, 2
        ], dtype=np.float32)

        # Edge index list for PyTorch Geometric / GAT: shape (2, num_edges)
        edges = []
        for i in range(4):
            for j in range(4):
                if self.adj_matrix[i, j] > 0:
                    edges.append((i, j))
        self.edge_index = np.array(edges, dtype=np.int64).T

    def _add_link(
        self,
        link_id: str,
        from_node: int,
        to_node: int,
        direction: str,
        length: float,
        capacity: int,
        is_internal: bool
    ):
        link = RoadLink(
            link_id=link_id,
            from_node=from_node,
            to_node=to_node,
            direction=direction,
            length=length,
            capacity=capacity,
            is_internal=is_internal
        )
        self.links[link_id] = link

    def _setup_node_links(self):
        # Approaches into Node 0:
        self.nodes[0].inbound_links = {
            'N': 'in_bound_N0',
            'S': 'link_2_to_0',
            'E': 'link_1_to_0',
            'W': 'in_bound_W0'
        }
        self.nodes[0].outbound_links = {
            'N': 'out_bound_N0',
            'S': 'link_0_to_2',
            'E': 'link_0_to_1',
            'W': 'out_bound_W0'
        }

        # Approaches into Node 1:
        self.nodes[1].inbound_links = {
            'N': 'in_bound_N1',
            'S': 'link_3_to_1',
            'E': 'in_bound_E1',
            'W': 'link_0_to_1'
        }
        self.nodes[1].outbound_links = {
            'N': 'out_bound_N1',
            'S': 'link_1_to_3',
            'E': 'out_bound_E1',
            'W': 'link_1_to_0'
        }

        # Approaches into Node 2:
        self.nodes[2].inbound_links = {
            'N': 'link_0_to_2',
            'S': 'in_bound_S2',
            'E': 'link_3_to_2',
            'W': 'in_bound_W2'
        }
        self.nodes[2].outbound_links = {
            'N': 'link_2_to_0',
            'S': 'out_bound_S2',
            'E': 'link_2_to_3',
            'W': 'out_bound_W2'
        }

        # Approaches into Node 3:
        self.nodes[3].inbound_links = {
            'N': 'link_1_to_3',
            'S': 'in_bound_S3',
            'E': 'in_bound_E3',
            'W': 'link_2_to_3'
        }
        self.nodes[3].outbound_links = {
            'N': 'link_3_to_1',
            'S': 'out_bound_S3',
            'E': 'out_bound_E3',
            'W': 'link_3_to_2'
        }

    def get_downstream_link(self, current_node: int, exit_direction: str) -> RoadLink:
        """Find the outgoing road link from an intersection in a given direction."""
        link_id = self.nodes[current_node].outbound_links.get(exit_direction)
        if link_id and link_id in self.links:
            return self.links[link_id]
        return None
