# Observers: the base classes of SketchUp's observers, and the registry that holds the observers that were added
# and fires their callbacks.
#
# Rodeo::Observers.add(kind, target, observer) registers one; the other families register theirs through it
# (their add_observer calls). Kinds: :app (Sketchup.add_observer, target nil), :tools (a model's Tools object),
# :selection, :view (a View), and any other kind a family names. Rodeo::Observers.fire(kind, target, method, *args)
# calls `method` on every observer of that kind and target that responds to it; an error is reported and the rest
# still run. Rodeo::Observers.remove takes one back.
#
# Which callbacks ever run (today):
#   ToolsObserver: onActiveToolChanged (every push and pop, and select_tool(nil)) and onToolStateChanged (1 when a tool
#     is activated, 0 when it is deactivated).
#   AppObserver: onNewModel and onOpenModel, when the page dispatches the observer pump with "model" (payload
#     {"kind": "new"} or {"kind": "open"}), and only for observers added with Sketchup.add_observer.
#   SelectionObserver: onSelectionBulkChange, when the page dispatches the pump with "selection", and only for
#     observers registered as :selection (the selection family does not register them yet).
# Every other callback of every base class exists and is empty: it never runs.
# The page's handle to the pump is side.observerPump (set by the host call observer_pump at load time).

# The observer base classes (SketchUp's Sketchup::*Observer): each with every callback the API names, as an
# empty method, so an extension can subclass one and override the callbacks it wants. The registry below keeps
# the observers that were added (Sketchup.add_observer, Tools#add_observer, View#add_observer) and fires the
# ones this layer can fire; see the notes after the classes for which callbacks ever run.

module Sketchup
  class AppObserver
    def expectsStartupModelNotifications(*_args)
      false
    end

    def onActivateModel(*_args)
      nil
    end

    def onCloseModel(*_args)
      nil
    end

    def onExtensionsLoaded(*_args)
      nil
    end

    def onNewModel(*_args)
      nil
    end

    def onOpenModel(*_args)
      nil
    end

    def onQuit(*_args)
      nil
    end

    def onUnloadExtension(*_args)
      nil
    end

  end
end

module Sketchup
  class DefinitionObserver
    def onComponentInstanceAdded(*_args)
      nil
    end

    def onComponentInstanceRemoved(*_args)
      nil
    end

  end
end

module Sketchup
  class DefinitionsObserver
    def onComponentAdded(*_args)
      nil
    end

    def onComponentPropertiesChanged(*_args)
      nil
    end

    def onComponentRemoved(*_args)
      nil
    end

    def onComponentTypeChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class DimensionObserver
    def onTextChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class EntitiesObserver
    def onActiveSectionPlaneChanged(*_args)
      nil
    end

    def onElementAdded(*_args)
      nil
    end

    def onElementModified(*_args)
      nil
    end

    def onElementRemoved(*_args)
      nil
    end

    def onEraseEntities(*_args)
      nil
    end

  end
end

module Sketchup
  class EntityObserver
    def onChangeEntity(*_args)
      nil
    end

    def onEraseEntity(*_args)
      nil
    end

  end
end

module Sketchup
  class EnvironmentsObserver
    def onEnvironmentAdd(*_args)
      nil
    end

    def onEnvironmentChange(*_args)
      nil
    end

    def onEnvironmentRemove(*_args)
      nil
    end

    def onEnvironmentSetCurrent(*_args)
      nil
    end

  end
end

module Sketchup
  class FrameChangeObserver
    def frameChange(*_args)
      nil
    end

  end
end

module Sketchup
  class InstanceObserver
    def onClose(*_args)
      nil
    end

    def onOpen(*_args)
      nil
    end

  end
end

module Sketchup
  class LayersObserver
    def onCurrentLayerChanged(*_args)
      nil
    end

    def onLayerAdded(*_args)
      nil
    end

    def onLayerChanged(*_args)
      nil
    end

    def onLayerFolderAdded(*_args)
      nil
    end

    def onLayerFolderChanged(*_args)
      nil
    end

    def onLayerFolderRemoved(*_args)
      nil
    end

    def onLayerRemoved(*_args)
      nil
    end

    def onParentFolderChanged(*_args)
      nil
    end

    def onRemoveAllLayers(*_args)
      nil
    end

  end
end

module Sketchup
  class MaterialsObserver
    def onMaterialAdd(*_args)
      nil
    end

    def onMaterialChange(*_args)
      nil
    end

    def onMaterialRefChange(*_args)
      nil
    end

    def onMaterialRemove(*_args)
      nil
    end

    def onMaterialSetCurrent(*_args)
      nil
    end

    def onMaterialUndoRedo(*_args)
      nil
    end

  end
end

module Sketchup
  class ModelObserver
    def onActivePathChanged(*_args)
      nil
    end

    def onAfterComponentSaveAs(*_args)
      nil
    end

    def onBeforeComponentSaveAs(*_args)
      nil
    end

    def onDeleteModel(*_args)
      nil
    end

    def onEraseAll(*_args)
      nil
    end

    def onExplode(*_args)
      nil
    end

    def onPidChanged(*_args)
      nil
    end

    def onPlaceComponent(*_args)
      nil
    end

    def onPostSaveModel(*_args)
      nil
    end

    def onPreSaveModel(*_args)
      nil
    end

    def onSaveModel(*_args)
      nil
    end

    def onTransactionAbort(*_args)
      nil
    end

    def onTransactionCommit(*_args)
      nil
    end

    def onTransactionEmpty(*_args)
      nil
    end

    def onTransactionRedo(*_args)
      nil
    end

    def onTransactionStart(*_args)
      nil
    end

    def onTransactionUndo(*_args)
      nil
    end

  end
end

module Sketchup
  class OptionsProviderObserver
    def onOptionsProviderChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class PagesObserver
    def onContentsModified(*_args)
      nil
    end

    def onElementAdded(*_args)
      nil
    end

    def onElementRemoved(*_args)
      nil
    end

  end
end

module Sketchup
  class RenderingOptionsObserver
    def onRenderingOptionsChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class SelectionObserver
    def onSelectionAdded(*_args)
      nil
    end

    def onSelectionBulkChange(*_args)
      nil
    end

    def onSelectionCleared(*_args)
      nil
    end

    def onSelectionRemoved(*_args)
      nil
    end

  end
end

module Sketchup
  class ShadowInfoObserver
    def onShadowInfoChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class ToolsObserver
    def onActiveToolChanged(*_args)
      nil
    end

    def onToolStateChanged(*_args)
      nil
    end

  end
end

module Sketchup
  class ViewObserver
    def onScaleFactorChange(*_args)
      nil
    end

    def onViewChanged(*_args)
      nil
    end

  end
end

module Rodeo
  module Observers
    @list = []

    class << self
      # Registers an observer for a kind and target. False when it was already registered.
      def add(kind, target, observer)
        return false if @list.any? { |k, t, o| k == kind && t.equal?(target) && o.equal?(observer) }

        @list << [kind, target, observer]
        true
      end

      def remove(kind, target, observer)
        before = @list.length
        @list = @list.reject { |k, t, o| k == kind && t.equal?(target) && o.equal?(observer) }
        @list.length != before
      end

      # Calls `method` with args on every observer registered for the kind and target that responds to it.
      def fire(kind, target, method, *args)
        @list.dup.each do |k, t, o|
          next unless k == kind && t.equal?(target) && o.respond_to?(method)

          begin
            o.public_send(method, *args)
          rescue StandardError => e
            Rodeo.report(e)
          end
        end
        nil
      end

      def count(kind = nil)
        kind ? @list.count { |k, _t, _o| k == kind } : @list.length
      end

      # The page dispatches this (the observer pump) when the drawing changed or the selection did.
      def pump(event, payload = {})
        payload = {} unless payload.is_a?(Hash)
        case event.to_s
        when "model"
          callback = payload["kind"].to_s == "new" ? :onNewModel : :onOpenModel
          fire(:app, nil, callback, Sketchup.active_model)
        when "selection"
          fire(:selection, nil, :onSelectionBulkChange, Sketchup.active_model.selection)
        else
          raise ArgumentError, "#{event.inspect} is not an observer event"
        end
        nil
      end
    end
  end
end

module Sketchup
  # Adds an application observer (for model events). True when it was added.
  def self.add_observer(observer)
    Rodeo::Observers.add(:app, nil, observer)
  end

  def self.remove_observer(observer)
    Rodeo::Observers.remove(:app, nil, observer)
  end
end

# The page's observer pump is handed to the editor when the API loads. Where the editor has no
# observer_pump call yet (a check that does not load calls/tools.ts), nothing is handed over, and
# the pump is not reachable from the page.
begin
  Rodeo::Host.call(:observer_pump, Rodeo.keep(Rodeo::Observers.method(:pump)))
rescue StandardError
  nil
end
