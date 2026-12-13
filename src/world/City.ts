import { Group } from 'three';
import { StaticColliders } from '../physics/Colliders';
import { BuildingGenerator } from './Buildings';
import { CityLayout } from './CityLayout';
import { Furniture } from './Furniture';
import { Landmarks } from './Landmarks';
import { PropField } from './Props';
import { Signals } from './Signals';
import { StreetDecor, type Anchor } from './StreetDecor';
import { buildStreets } from './Streets';

/** Assemble la ville complète et expose ses données de jeu. */
export class City {
  readonly layout = new CityLayout();
  readonly colliders = new StaticColliders();
  readonly props = new PropField();
  readonly group = new Group();
  readonly signals: Signals;
  readonly decor: StreetDecor;
  private readonly landmarks: Landmarks;
  private readonly furniture: Furniture;

  constructor() {
    const buildings = new BuildingGenerator(this.layout, this.colliders);
    this.landmarks = new Landmarks(this.layout, this.colliders);
    this.group.add(buildStreets(this.layout), buildings.build(), this.landmarks.group);
    this.furniture = new Furniture(this.layout, buildings.terraces, this.colliders, this.props, this.group);
    this.signals = new Signals(this.layout, this.props, this.group);
    this.decor = new StreetDecor(this.layout, buildings.terraces, this.furniture.seats, this.colliders, this.props, this.group);
  }

  /** Places tenues par des figurants. */
  get anchors(): readonly Anchor[] {
    return this.decor.anchors;
  }

  update(dt: number, playerX: number, playerZ: number): void {
    this.signals.update(dt);
    this.props.update(dt, playerX, playerZ);
    this.furniture.update(playerX, playerZ);
    this.landmarks.update(dt);
  }
}
