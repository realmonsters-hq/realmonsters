import { ReactFlow, Background, type Node } from "@xyflow/react";
import { useState } from "react";

export function FlowEditor({ nodes }: { nodes: Node[] }) {
  const [n] = useState(nodes);
  return <ReactFlow nodes={n}><Background /></ReactFlow>;
}
