import { Module, Controller, Get, Post, Patch, Param, Body, Res, Req } from '@nestjs/common';
import { SaasService } from './saas.service';

@Controller('saas')
class SaasController {
  constructor(private readonly saas: SaasService) {}
  @Post('auth/register') register(@Body() body: any, @Res({ passthrough: true }) res: any) { return this.saas.register(body, res); }
  @Post('auth/login') login(@Body() body: any, @Res({ passthrough: true }) res: any) { return this.saas.login(body, res); }
  @Post('auth/logout') logout(@Req() req: any, @Res({ passthrough: true }) res: any) { return this.saas.logout(req, res); }
  @Get('me') me() { return this.saas.me(); }
  @Post('organizations') create(@Body() body: any) { return this.saas.createOrganization(body); }
  @Get('members') members() { return this.saas.members(); }
  @Post('members') add(@Body() body: any) { return this.saas.addMember(body); }
  @Patch('members/:id') update(@Param('id') id: string, @Body() body: any) { return this.saas.updateMember(id, body); }
  @Get('usage') usage() { return this.saas.usage(); }
  @Get('audit') audit() { return this.saas.audit(); }
}

@Module({ providers: [SaasService], controllers: [SaasController], exports: [SaasService] })
export class SaasModule {}
