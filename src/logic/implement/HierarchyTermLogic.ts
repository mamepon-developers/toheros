import { injectable } from "inversify";
import type { IHierarchyTermLogic } from "../interfaces/IHierarchyTermLogic.ts";

const PROJECT_WORD = /\bProject\b/g;

@injectable()
export class HierarchyTermLogic implements IHierarchyTermLogic {
  resolveParentTerm(parentInDifferentRepository: boolean): string {
    return parentInDifferentRepository ? "Task" : "Project";
  }

  resolveChildTerm(parentInDifferentRepository: boolean): string {
    return parentInDifferentRepository ? "SubTask" : "SubProject";
  }

  localizeParentTerm(
    text: string,
    parentInDifferentRepository: boolean,
  ): string {
    if (!parentInDifferentRepository) return text;
    return text.replace(PROJECT_WORD, this.resolveParentTerm(true));
  }
}
