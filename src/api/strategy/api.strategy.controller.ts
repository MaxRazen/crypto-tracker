import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { StrategyEngineService } from '../../strategy/strategy-engine.service';
import {
  DEFAULT_STRATEGY_PARAMS,
  StrategySnapshot,
} from '../../strategy/strategy.types';
import { CreateStrategyDto, UpdateStrategyDto } from './dto/strategy.dto';

@ApiTags('strategy')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('api/strategy')
export class ApiStrategyController {
  constructor(private readonly strategyEngine: StrategyEngineService) {}

  @Get('defaults')
  @ApiOperation({ summary: 'Get default strategy parameters' })
  getDefaults() {
    return DEFAULT_STRATEGY_PARAMS;
  }

  @Get()
  @ApiOperation({ summary: 'List all strategies with live snapshots' })
  @ApiResponse({ status: 200, description: 'Strategy snapshots' })
  findAll(): StrategySnapshot[] {
    return this.strategyEngine.getSnapshots();
  }

  @Get(':pair')
  @ApiOperation({ summary: 'Get one strategy snapshot' })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  findOne(@Param('pair') pair: string): StrategySnapshot {
    const snapshot = this.strategyEngine.getSnapshot(pair);
    if (!snapshot) {
      throw new NotFoundException(`Strategy for ${pair} not found`);
    }
    return snapshot;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a strategy for a pair (disabled, signal mode by default)',
  })
  @ApiResponse({ status: 201, description: 'Strategy created' })
  async create(@Body() dto: CreateStrategyDto): Promise<StrategySnapshot> {
    try {
      return await this.strategyEngine.createStrategy(
        dto.pair,
        dto.mode ?? 'signal',
        dto.params ?? {},
      );
    } catch (err) {
      throw new BadRequestException(err.message);
    }
  }

  @Patch(':pair')
  @ApiOperation({ summary: 'Update a strategy (enable/disable, mode, params)' })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  async update(
    @Param('pair') pair: string,
    @Body() dto: UpdateStrategyDto,
  ): Promise<StrategySnapshot> {
    try {
      return await this.strategyEngine.updateStrategy(pair, dto);
    } catch (err) {
      throw new NotFoundException(err.message);
    }
  }

  @Delete(':pair')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a strategy' })
  @ApiParam({ name: 'pair', example: 'BTC-USDT' })
  async remove(@Param('pair') pair: string): Promise<void> {
    await this.strategyEngine.deleteStrategy(pair);
  }
}
