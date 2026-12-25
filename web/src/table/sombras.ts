/** Kit Sombras do Deserto no app: nomes do livro, ficha inicial e ameaças prontas. As contas são de server/src/sombras.ts. */
import type { Attr, Die, Hero, Threat, TokenArt, TokenFields } from './store';

export const ATTRS: { id: Attr; name: string; burden: string }[] = [
  { id: 'for', name: 'Força', burden: 'Ferido' },
  { id: 'agi', name: 'Agilidade', burden: 'Lento' },
  { id: 'car', name: 'Carisma', burden: 'Abalado' },
  { id: 'int', name: 'Inteligência', burden: 'Confuso' },
];
export const GRADES: Die[] = [4, 6, 8, 10, 12];
export const ORIGINS: { name: string; talents: string[] }[] = [
  { name: 'Sucateiro', talents: ['Olho para Recursos', 'Improviso Nato', 'Casca Grossa'] },
  { name: 'Trabalhador', talents: ['Força do Trabalho', 'Espírito de Equipe', 'Conhecimento Industrial'] },
  { name: 'Soldado', talents: ['Treinamento Militar', 'Disciplina Férrea', 'Táticas de Combate'] },
  { name: 'Intelectual', talents: ['Erudição', 'Análise Rápida', 'Memória Eidética'] },
  { name: 'Andarilho', talents: ['Pés Ligeiros', 'Instinto de Sobrevivência', 'Adaptabilidade'] },
  { name: 'Nobre Decaído', talents: ['Educação Refinada', 'Rede de Contatos', 'Código de Honra'] },
];
export const GROUPS = ['Garimpeiros de Asa de Deus', 'Caravaneiros', 'Coletores da Aurora', 'Rebeldes da Liberdade', 'Mercenários sem Bandeira', 'Artistas do Povo de Baixo'];
export const CRAFTS = ['Rastreio', 'Conhecimento', 'Tecnologia', 'Lábia', 'Furtividade', 'Medicina', 'Pilotagem', 'Artes e Ofícios', 'Mineração'];

const FRESH = () => [false, false, false, false];
export const newHero = (): Hero => ({
  kind: 'heroi', dice: { for: 8, agi: 10, car: 4, int: 6 }, shadow: true, level: 1, weapon: 1, hit: 'agi',
  armor: 1, maxArmor: 1, breath: 8, maxBreath: 8, burdens: FRESH(),
  origin: '', group: '', crafts: [], question: '', sp: 0, rr: 0, notes: '',
});
export const newThreat = (): Threat => ({
  kind: 'ameaca', die: 6, res: 6, grade: 1, damage: 3, damageEyes: false, limit: 3,
  armor: 1, maxArmor: 1, breath: 6, maxBreath: 6, burdens: FRESH(), notes: '',
});

interface Beast {
  art: TokenArt;
  name: string;
  info: string;
  color: string;
  size: number;
  hp: number;
  sd: Threat;
}
/** Bestiário do livro. O dano já soma a arma que a ameaça carrega. */
const beast = (art: TokenArt, name: string, info: string, color: string, size: number, die: Die, res: Die, grade: number, hp: number, armor: number, damage: number, damageEyes: boolean, limit: number, notes: string): Beast => ({
  art, name, info, color, size, hp,
  sd: { kind: 'ameaca', die, res, grade, damage, damageEyes, limit, armor, maxArmor: armor, breath: hp, maxBreath: hp, burdens: FRESH(), notes },
});
export const BEASTS: Beast[] = [
  beast('verme', 'Verme das Areias', 'Brutamontes · Grau 1', '#c0632f', 3, 6, 6, 1, 14, 3, 7, false, 3,
    'Resiste a Cinético (1). Fraco contra Energético: fogo e vibração fazem ele sair da areia.\nEmboscada sob a areia: vantagem em Partir pra Cima no primeiro turno da Cena.\nSaque: ácido digestivo (1 Rr).'),
  beast('saqueador', 'Saqueador do Deserto', 'Horda · Grau 1', '#a8452c', 1, 4, 6, 1, 5, 1, 4, false, 0,
    'Horda: começa em 3 Zonas e perde uma quando a Saúde zera, em vez de marcar Fardos. Resiste a Cinético.\nVantagem para Atravessar o Perigo ao se esconder. Foge quando perde metade das Zonas.'),
  beast('aracnideo', 'Aracnídeo Cristalino', 'Especialista · Grau 2', '#2f9fd0', 2, 8, 10, 2, 8, 4, 6, true, 3,
    'Resiste a Cinético. Camufla-se na areia.\nTeia Cristalizada (Ação): uma Zona vira Movimento Dificultado e um alvo fica Agarrado.\nSaque: quitina cristalina (1 Rr).'),
  beast('cultista', 'Cultista da Convergência', 'Especialista · Grau 2', '#a13a72', 1, 8, 10, 2, 8, 2, 3, true, 3,
    'Dano Sombrio. Imune a Convencer.\nQuer conversões, sacrifícios e levar "escolhidos" ao planeta.'),
  beast('cacador', 'Caçador de Recompensas', 'Chefe · Grau 3', '#c3922f', 1, 12, 12, 3, 18, 2, 8, true, 4,
    'Chefe: turnos por rodada iguais à metade do grupo.\nRifle de Cristal Fásico, Granada de Choque e uma Moto do Deserto. Pode ser comprado.'),
  beast('ceifador', 'Ceifador das Sombras', 'Chefe · Grau 3', '#7a49b8', 2, 12, 12, 3, 22, 0, 7, true, 4,
    'Chefe: turnos por rodada iguais à metade do grupo.\nImune a Sombrio. Fraco contra Energético (luz forte). Atravessa coisas sólidas e drena vida.\nSaque: essência sombria (2 Rr).'),
  beast('colosso', 'Colosso de Areia', 'Chefe · Grau 3', '#b56d42', 4, 8, 12, 3, 26, 7, 9, false, 4,
    'Chefe: turnos por rodada iguais à metade do grupo.\nResiste a Cinético (2) e Sombrio (1). No fim de cada rodada sobre areia, recupera 4 de Fôlego.\nTodas as Zonas ganham Tempestade de Areia. Use Segunda Forma. Saque: núcleo de cristal (3 Rr).'),
];
export const beastFields = (b: Beast): TokenFields => ({ name: b.name, info: b.info, art: b.art, color: b.color, size: b.size, ownerId: null, hp: b.hp, maxHp: b.hp, bonus: 0, hidden: true });

/** O mesmo cálculo do servidor (damageOf), para o botão já mostrar o número. */
export const damageOf = (sd: Hero | Threat, eyes: number) =>
  sd.kind === 'heroi' ? sd.level + Math.ceil(sd.dice[sd.hit] / 2) + sd.weapon : sd.damage + (sd.damageEyes ? eyes : 0);
