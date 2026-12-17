import type {
  DispatchCrossParentContextDto,
  ResolveDispatchScopeContextDto,
  ResolveTokenScopeInputDto,
  VerifyAppReposContextDto,
} from "../../../core/entities/dto/index.ts";

export interface ITokenScopeContextLoader {
  loadResolveTokenScopeContext(): Promise<ResolveTokenScopeInputDto>;
  loadVerifyAppReposContext(): Promise<VerifyAppReposContextDto>;
  loadResolveDispatchScopeContext(): Promise<ResolveDispatchScopeContextDto>;
  loadDispatchCrossParentContext(): Promise<DispatchCrossParentContextDto>;
}
