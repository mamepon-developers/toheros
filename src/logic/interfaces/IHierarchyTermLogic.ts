import type { RepositoryHierarchyConfigDto } from "../../../core/entities/dto/index.ts";
import type {
  KanbanStatus,
  RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
} from "../../../core/entities/vo/index.ts";

/**
 * リポジトリの役割に応じた親子階層呼称・ステータス・ラベルを解決する純粋ロジック。
 * - 親リポジトリ (`parent`): 親 Issue = `ProjectGroup`、子 Issue = `Project`、ラベル = `status:projectgroup`
 * - 子／単一リポジトリ (`child`, 既定): 親 Issue = `TaskGroup`、子 Issue = `Task`、ラベル = `status:taskgroup`
 */
export interface IHierarchyTermLogic {
  /** `repositories` 設定からリポジトリ役割（`parent` | `child`）を導出する（未設定・単一リポジトリは `child`）。 */
  resolveRepositoryRole(
    repositories?: RepositoryHierarchyConfigDto,
  ): RepositoryHierarchyRoleVo;
  /** ロールに対応する親 Issue のカンバンステータス（`ProjectGroup` | `TaskGroup`）。 */
  resolveGroupStatus(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): KanbanStatus;
  /** ロールに対応する親 Issue のステータスラベル（`status:projectgroup` | `status:taskgroup`）。 */
  resolveGroupLabel(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "status:projectgroup" | "status:taskgroup";
  /** 親 Issue の呼称（`ProjectGroup` | `TaskGroup`）。 */
  resolveParentTerm(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "ProjectGroup" | "TaskGroup";
  /** 子 Issue の呼称（`Project` | `Task`）。 */
  resolveChildTerm(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "Project" | "Task";
  /** 定型文中の親呼称（`Project` / `ProjectGroup` / `TaskGroup`）と `status:*` ラベルをロールに合わせて置換する。 */
  localizeParentTerm(
    text: string,
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): string;
}
