import { injectable } from "inversify";
import type { RepositoryHierarchyConfigDto } from "../../../core/entities/dto/index.ts";
import {
  type KanbanStatus,
  type RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
} from "../../../core/entities/vo/index.ts";
import type { IHierarchyTermLogic } from "../interfaces/IHierarchyTermLogic.ts";

const toRoleVo = (
  role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
): RepositoryHierarchyRoleVo =>
  role instanceof RepositoryHierarchyRoleVo
    ? role
    : role === "parent"
      ? RepositoryHierarchyRoleVo.Parent
      : RepositoryHierarchyRoleVo.Child;

@injectable()
export class HierarchyTermLogic implements IHierarchyTermLogic {
  resolveRepositoryRole(
    repositories?: RepositoryHierarchyConfigDto,
  ): RepositoryHierarchyRoleVo {
    if (repositories?.role) return repositories.role;
    return (repositories?.children.length ?? 0) > 0
      ? RepositoryHierarchyRoleVo.Parent
      : RepositoryHierarchyRoleVo.Child;
  }

  resolveGroupStatus(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): KanbanStatus {
    return toRoleVo(role).groupStatus;
  }

  resolveGroupLabel(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "status:projectgroup" | "status:taskgroup" {
    return toRoleVo(role).groupLabel;
  }

  resolveParentTerm(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "ProjectGroup" | "TaskGroup" {
    return toRoleVo(role).parentTerm;
  }

  resolveChildTerm(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): "Project" | "Task" {
    return toRoleVo(role).childTerm;
  }

  localizeParentTerm(
    text: string,
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): string {
    return toRoleVo(role).localizeTerms(text);
  }
}
