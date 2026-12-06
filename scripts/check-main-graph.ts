import {
	architectureCallPaths,
	assertArchitectureCallPaths,
	countArchitectureCallEdges,
	type GraphDump,
} from "./check-graph-architecture";
import {
	assertOperationCoverage,
	operationCoverageContracts,
	operationCoverageEdges,
} from "./check-operation-coverage";
import {
	assertOperationsSpecGraph,
	operationsSpecGraphEdges,
	operationsSpecOperationCount,
} from "./check-operations-spec-graph";

export function assertMainGraphContracts(graph: GraphDump): void {
	assertOperationCoverage(graph);
	assertArchitectureCallPaths(graph);
	assertOperationsSpecGraph(graph);
}

if (import.meta.main) {
	const graph = (await Bun.stdin.json()) as GraphDump;
	try {
		assertMainGraphContracts(graph);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		console.error(
			"Fix the code, not the contract: call the named operation invoker directly from the CLI or MCP adapter (callbacks and dynamic dispatch leave no graph edge) and cover new shared behavior with a direct-import test. Change the contracts in scripts/ only when the architecture itself changes.",
		);
		process.exit(1);
	}

	console.log(
		`Shared operation graph coverage preserves ${operationCoverageContracts.length} families across ${operationCoverageEdges.length} direct graph edges.`,
	);
	console.log(
		`Main graph preserves ${architectureCallPaths.length} architecture paths across ${countArchitectureCallEdges()} direct call edges.`,
	);
	console.log(
		`Operations spec preserves ${operationsSpecOperationCount} described operations across ${operationsSpecGraphEdges.length} direct graph edges.`,
	);
}
