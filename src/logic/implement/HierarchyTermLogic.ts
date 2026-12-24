import { injectable } from "inversify";
import type { RepositoryHierarchyConfigDto } from "../../../core/entities/dto/index.ts";
import {
  type KanbanStatus,
  RepositoryHierarchyRoleVo,
} from "../../../core/entities/vo/index.ts";
import type { IHierarchyTermLogic } from "../interfaces/IHierarchyTermLogic.ts";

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

  resolveGroupStatus(role: RepositoryHierarchyRoleVo): KanbanStatus {
    return role.groupStatus;
  }

  resolveGroupLabel(
    role: RepositoryHierarchyRoleVo,
  ): "status:projectgroup" | "status:taskgroup" {
    return role.groupLabel;
  }

  resolveParentTerm(
    role: RepositoryHierarchyRoleVo,
  ): "ProjectGroup" | "TaskGroup" {
    return role.parentTerm;
  }

  resolveChildTerm(role: RepositoryHierarchyRoleVo): "Project" | "Task" {
    return role.childTerm;
  }

  localizeParentTerm(text: string, role: RepositoryHierarchyRoleVo): string {
    return role.localizeTerms(text);
  }
}
