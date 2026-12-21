import type {
  ClientAddBoardItemResultDto,
  ClientBoardDto,
  ClientBoardFieldOptionDto,
  ClientEnsureSingleSelectOptionInputDto,
  ClientResolveBoardInputDto,
  ClientUpdateSingleSelectFieldInputDto,
} from "../../../core/entities/dto/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";

export interface IClientBoardApi {
  resolveBoard(
    input: ClientResolveBoardInputDto,
  ): Promise<ClientBoardDto | null>;
  findItemId(boardId: TextVo, contentId: TextVo): Promise<TextVo | null>;
  addItem(
    boardId: TextVo,
    contentId: TextVo,
  ): Promise<ClientAddBoardItemResultDto>;
  updateSingleSelectField(
    input: ClientUpdateSingleSelectFieldInputDto,
  ): Promise<void>;
  ensureSingleSelectOption?(
    input: ClientEnsureSingleSelectOptionInputDto,
  ): Promise<ClientBoardFieldOptionDto | null>;
}
