import { StudioComponent, CircuitWire, NetlistNode, TerminalPin } from './types';

export interface ComponentWiringStatus {
  componentId: string;
  isPowered: boolean;
  isGrounded: boolean;
  isSignalConnected: boolean;
  isFullyWired: boolean;
  connectedGpioName: string | null;
  voltageRail: '5V' | '3.3V' | null;
}

export interface NetlistEvaluation {
  graph: Map<string, NetlistNode>;
  componentStatus: Map<string, ComponentWiringStatus>;
  activeWireIds: Set<string>;
}

export function buildNetlistGraph(
  components: StudioComponent[],
  wires: CircuitWire[]
): Map<string, NetlistNode> {
  const nodes = new Map<string, NetlistNode>();

  // Initialize nodes for every terminal in every component
  components.forEach((comp) => {
    comp.terminals.forEach((term) => {
      nodes.set(term.id, {
        terminalId: term.id,
        componentId: comp.id,
        connectedTerminalIds: [],
      });
    });
  });

  // Populate graph edges based on wires
  wires.forEach((wire) => {
    const nodeA = nodes.get(wire.fromTerminalId);
    const nodeB = nodes.get(wire.toTerminalId);

    if (nodeA && nodeB) {
      if (!nodeA.connectedTerminalIds.includes(wire.toTerminalId)) {
        nodeA.connectedTerminalIds.push(wire.toTerminalId);
      }
      if (!nodeB.connectedTerminalIds.includes(wire.fromTerminalId)) {
        nodeB.connectedTerminalIds.push(wire.fromTerminalId);
      }
    }
  });

  // Also connect breadboard internal buses (e.g. Columns 1-63 rows A-E, F-J, VCC/GND rails)
  components.forEach((comp) => {
    if (comp.type === 'breadboard') {
      // Connect vertical 5-hole buses (A-E and F-J)
      for (let col = 1; col <= 63; col++) {
        const topRowHoles = comp.terminals.filter(
          (t) =>
            t.name.startsWith(`H_${col}_`) &&
            ['A', 'B', 'C', 'D', 'E'].some((r) => t.name.endsWith(r))
        );
        const botRowHoles = comp.terminals.filter(
          (t) =>
            t.name.startsWith(`H_${col}_`) &&
            ['F', 'G', 'H', 'I', 'J'].some((r) => t.name.endsWith(r))
        );

        connectTerminalGroup(
          nodes,
          topRowHoles.map((t) => t.id)
        );
        connectTerminalGroup(
          nodes,
          botRowHoles.map((t) => t.id)
        );
      }

      // Connect Top & Bottom Power Rails
      const vccTop = comp.terminals
        .filter((t) => t.name.startsWith('RAIL_VCC_TOP'))
        .map((t) => t.id);
      const gndTop = comp.terminals
        .filter((t) => t.name.startsWith('RAIL_GND_TOP'))
        .map((t) => t.id);
      const vccBot = comp.terminals
        .filter((t) => t.name.startsWith('RAIL_VCC_BOT'))
        .map((t) => t.id);
      const gndBot = comp.terminals
        .filter((t) => t.name.startsWith('RAIL_GND_BOT'))
        .map((t) => t.id);

      connectTerminalGroup(nodes, vccTop);
      connectTerminalGroup(nodes, gndTop);
      connectTerminalGroup(nodes, vccBot);
      connectTerminalGroup(nodes, gndBot);
    }
  });

  return nodes;
}

function connectTerminalGroup(nodes: Map<string, NetlistNode>, ids: string[]) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const nodeA = nodes.get(ids[i]);
      const nodeB = nodes.get(ids[j]);
      if (nodeA && nodeB) {
        if (!nodeA.connectedTerminalIds.includes(ids[j]))
          nodeA.connectedTerminalIds.push(ids[j]);
        if (!nodeB.connectedTerminalIds.includes(ids[i]))
          nodeB.connectedTerminalIds.push(ids[i]);
      }
    }
  }
}

/**
 * Evaluates connected electrical nets (power, ground, and MCU GPIO continuity)
 * using the breadboard/wire netlist graph.
 */
export function evaluateCircuitNetlist(
  components: StudioComponent[],
  wires: CircuitWire[]
): NetlistEvaluation {
  const graph = buildNetlistGraph(components, wires);
  const compById = new Map<string, StudioComponent>();
  const termById = new Map<string, TerminalPin>();

  components.forEach((comp) => {
    compById.set(comp.id, comp);
    comp.terminals.forEach((term) => termById.set(term.id, term));
  });

  // Group terminals into connected nets via BFS
  const terminalToNet = new Map<string, number>();
  const nets: Array<{
    has5V: boolean;
    has3V3: boolean;
    hasGnd: boolean;
    mcuGpioNames: string[];
    hasPeripheralSignal: boolean;
  }> = [];

  for (const termId of graph.keys()) {
    if (terminalToNet.has(termId)) continue;
    const netIdx = nets.length;
    const netInfo = {
      has5V: false,
      has3V3: false,
      hasGnd: false,
      mcuGpioNames: [] as string[],
      hasPeripheralSignal: false,
    };

    const queue: string[] = [termId];
    terminalToNet.set(termId, netIdx);

    while (queue.length > 0) {
      const currId = queue.shift()!;
      const term = termById.get(currId);
      const comp = term ? compById.get(term.componentId) : undefined;

      if (term && comp) {
        const isMcu = comp.type === 'esp32' || comp.type === 'esp8266';
        const isPsu = comp.type === 'power_supply';

        if (isPsu && term.type === 'vcc') netInfo.has5V = true;
        if (isPsu && term.type === 'gnd') netInfo.hasGnd = true;

        if (isMcu) {
          if (term.id.endsWith('_vin')) netInfo.has5V = true;
          if (term.id.endsWith('_3v3') || term.id.includes('_3v3_'))
            netInfo.has3V3 = true;
          if (term.type === 'gnd') netInfo.hasGnd = true;
          if (term.type === 'gpio') netInfo.mcuGpioNames.push(term.name);
        }

        if (!isMcu && !isPsu && comp.type !== 'breadboard' && term.type === 'signal') {
          netInfo.hasPeripheralSignal = true;
        }
      }

      const node = graph.get(currId);
      if (node) {
        for (const neighborId of node.connectedTerminalIds) {
          if (!terminalToNet.has(neighborId)) {
            terminalToNet.set(neighborId, netIdx);
            queue.push(neighborId);
          }
        }
      }
    }

    nets.push(netInfo);
  }

  // Evaluate component continuity
  const componentStatus = new Map<string, ComponentWiringStatus>();

  components.forEach((comp) => {
    if (
      comp.type === 'esp32' ||
      comp.type === 'esp8266' ||
      comp.type === 'breadboard' ||
      comp.type === 'power_supply'
    ) {
      return;
    }

    const vccTerm = comp.terminals.find((t) => t.type === 'vcc');
    const gndTerm = comp.terminals.find((t) => t.type === 'gnd');
    const sigTerm = comp.terminals.find((t) => t.type === 'signal');

    const vccNet = vccTerm ? nets[terminalToNet.get(vccTerm.id) ?? -1] : undefined;
    const gndNet = gndTerm ? nets[terminalToNet.get(gndTerm.id) ?? -1] : undefined;
    const sigNet = sigTerm ? nets[terminalToNet.get(sigTerm.id) ?? -1] : undefined;

    const connectedGpioName = sigNet?.mcuGpioNames[0] ?? null;
    const isSignalConnected = Boolean(connectedGpioName);
    const isGrounded = Boolean(gndNet?.hasGnd);
    const voltageRail: '5V' | '3.3V' | null = vccNet?.has5V
      ? '5V'
      : vccNet?.has3V3
      ? '3.3V'
      : null;

    // LEDs only have Anode (signal) + Cathode (GND) without a dedicated VCC pin
    const isPowered = vccTerm ? Boolean(voltageRail) : isSignalConnected;
    const isFullyWired = isPowered && isGrounded && isSignalConnected;

    componentStatus.set(comp.id, {
      componentId: comp.id,
      isPowered,
      isGrounded,
      isSignalConnected,
      isFullyWired,
      connectedGpioName,
      voltageRail,
    });
  });

  // Evaluate energized / active signal wires
  const activeWireIds = new Set<string>();
  wires.forEach((wire) => {
    const netIdx = terminalToNet.get(wire.fromTerminalId);
    if (netIdx === undefined) return;
    const net = nets[netIdx];
    const hasActiveSignal = net.mcuGpioNames.length > 0 && net.hasPeripheralSignal;
    if (net.has5V || net.has3V3 || net.hasGnd || hasActiveSignal) {
      activeWireIds.add(wire.id);
    }
  });

  return { graph, componentStatus, activeWireIds };
}
