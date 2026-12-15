export * from "./generated/index";
export {
	createClient,
	type DiscardedErrorBody,
	type ErrorBodyConfig,
	type ErrorBodyMode,
} from "./src/client/error-body";
export type {
	Client,
	ClientOptions,
	Config,
	CreateClientConfig,
	Options,
	RequestOptions,
	RequestResult,
	ResolvedRequestOptions,
	ResponseStyle,
	TDataShape,
} from "./generated/client/types.gen";

export {
	getCampaigns,
	type GetCampaignsData,
} from "./src/client/campaign-query";
